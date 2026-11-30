// PerfFamily — Event Lab port of pages/Performance.tsx (2026-07-28).
// Faithful copy except the Event Returns view, which now computes rows
// client-side via dataService.getEventReturns (the server feed returned
// eventCount 0 for every kind and carried no median).
import { useExpandedSync } from "@/lib/usePersistedExpanded";
import { getClassTaxonomy } from "@/lib/classTaxonomy";
import { Fragment, useState, useMemo, useCallback, useRef, useEffect } from "react";
import { useQuery } from "@tanstack/react-query";
import { useAppContext } from "@/lib/appContext";
import { useWorkspaceState } from "@/lib/workspaceState";
import { useWorkspaceTab } from "@/lib/workspaceContext";
import { getDefaultFilters, serializeFilters, deserializeFilters } from "@/lib/filterHelpers";
import { filterPerformanceData } from "@/lib/filterPerformanceData";
import { TableWindow, SpacerRow } from "@/components/TableWindow";
import { fetchPerfData } from "@/lib/fetchPerfData";
import { getMetricSeries, getTickers, getEvents, isMacroEvent } from "@/lib/dataService";
import { companyEventDatesBy } from "@/lib/companyEvents";
import { fetchMonthlySeasonality } from "@/lib/fetchMonthlySeasonality";
import { fetchSeasonalPatterns } from "@/lib/fetchSeasonalPatterns";
import { MONTHLY_LABELS } from "@/lib/monthlyLabels";
import {
  getEventReturns,
  getPairEventReturns,
  EVENT_WINDOWS_PRE,
  EVENT_WINDOWS_POST,
  EVENT_WINDOW_LABELS,
  eventHasPreWindows,
  type EventType,
} from "@/lib/dataService";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import DateInput from "@/components/DateInput";
import { Download, Loader2, Search, X } from "lucide-react";
import { AddPairControl } from "@/components/AddPairControl";
import { usePairSet } from "@/lib/usePairSet";
import { legsOf } from "@/lib/pairSet";
import { splitPairKey } from "@/lib/wallPairs";
import { loadLegCloses, mapPool, ratioBars, type LegPoint } from "@/lib/pairLegSeries";
import { basketSeasonalRow, barsSeasonalPricing, type BasketBar } from "@/lib/perfCompositeRows";
import { runPairRows, runBasketRows, runSeasonalRows } from "@/lib/perfCompositeRun";
import { runSeasonalRankScores } from "@/lib/perfGroupRun";
import { lazyBarsRecord, mergeBarsRecords, type BarsRecord } from "@/lib/lazyBars";
import { excessVsOthersBars } from "@/lib/excessBars";
import { SeasonalGroupCalls } from "@/components/seasonal/SeasonalGroupCalls";
import { PerfGroupCalls } from "@/components/perf/PerfGroupCalls";
import { Hinted } from "@/components/Hinted";
import { monthlyScores, momentumScores, eventScores, monthlyGroupRange, seasonalRankGroupRange, momentumGroupRange, eventGroupRange } from "@/lib/perfGroupScores";
import { srHorizon } from "@shared/seasonalRank";
import "@/lib/hints/perfGroupCalls";

/** Per-view default range widening = the nearest option to each view's walk-forward fit on prod
 *  (2026-11-13, at the view's default settings): Monthly ×1.68 / ×1.67, Seasonal Rank 1M ×1.57 / ×1.60,
 *  Periods 3M ×1.27 / ×1.26, Event Returns earnings +1W ×1.39 / ×1.27. Validate re-fits for other settings. */
const PGC_WIDEN_DEFAULTS = {
  monthly: { bear: 1.75, bull: 1.75 },
  seasonalRank: { bear: 1.5, bull: 1.5 },
  momentum: { bear: 1.25, bull: 1.25 },
  events: { bear: 1.5, bull: 1.25 },
};
const PGC_LOOKBACKS = [{ bars: 21, label: "1M" }, { bars: 63, label: "3M" }, { bars: 126, label: "6M" }, { bars: 252, label: "12M" }] as const;
const PGC_EVENT_WINS = [{ bars: 1, key: "1D", label: "+1D" }, { bars: 5, key: "1W", label: "+1W" }, { bars: 21, key: "1M", label: "+1M" }] as const;
const PGC_MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
import { yieldMain } from "@/lib/yieldMain";
import { navigateToTicker } from "@/lib/navigateToTicker";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { TrendingDown } from "@/lib/trending-down";
import { ArrowUpDown } from "@/lib/arrow-up-down";
import { SortAsc, SortDesc } from "lucide-react";
import ClassificationFilters from "@/components/ClassificationFilters";
import { useGeoFilter } from "@/lib/useGeoFilter";
import { useBasketScope, BasketScopeSelect } from "@/components/BasketScopeSelect";
import { PagePresets } from "@/components/PagePresets";
import { useUniversePin } from "@/lib/universePin";
import { UniversePinBanner } from "@/components/UniversePinBanner";
import { useBaskets, type Basket } from "@/lib/useBaskets";
import { getBasketOhlc } from "@/lib/basketOhlc";
import { useColumnFilters, type FilterColumn, type ColumnFilterState } from "@/lib/columnFilters";
import { ColumnFilterBar, ColumnFilterButton } from "@/components/ColumnFilter";
import { swHeader, swHint, swFilterLabel, type SwConcept } from "@/lib/seasonalWindowColumns";
import { periodCol, quarterCol, monthCol, eventCol, EVENTS_COL, PATH_COL_HEADER, pathColHint } from "@/lib/perfGridColumns";
import type { Hint } from "@/lib/hints/types";
import { seasonalWindowPool, visibleSeasonalRows, SEASONAL_WINDOW_COLUMNS, seasonalWindowColumns, liveTrack, rowHoverClass, LIVE_TITLE, type SeasonalWindow, type SeasonalPatternRow, type SeasonalView } from "@/lib/seasonalWindows";
import { scanSeasonalWindows, seasonalWindowPaths, type SeasonalScanOpts, type SeasonalPaths } from "@shared/seasonalScan";
import { SeasonalPathPanel } from "./SeasonalPathPanel";
import { CourseBadge, CourseRest, courseShare } from "@/components/CourseBadge";
import { LiveTally, tallyLive } from "@/components/LiveTally";
import { PeriodChartsButton } from "@/components/PeriodChartsButton";
import { calendarBands, openPeriodInCharts, rangeForYears } from "@/lib/periodCharts";
import { usePersistedState } from "@/lib/persistedState";
import { ScanSettingsSection, WindowsSection, SectionHeader, Badge, SEASONAL_SETTINGS_DEFAULTS, compositeChartSymbol, type SeasonalSettings } from "./SeasonalSections";
import { SeasonalRankSection, SEASONAL_RANK_DEFAULTS, type SeasonalRankCfg } from "./SeasonalRankSection";
import { RegimesSection, REGIME_CFG_DEFAULTS, REGIME_ALERT_KEY, hydrateRegimeCfg, type RegimeCfg, type RegimeComposite } from "./RegimesSection";
import { usePerfSparks, pathDetailFor, useSeasonalSparksLive, type Spark, type PerfPathView } from "@/lib/perfPathsData";
import { Sparkline } from "@/components/perf/Sparkline";
import { SparkCell } from "@/components/perf/SparkCell";
import { PathDialog } from "@/components/perf/PathDialog";
import { PathSizeProvider, PathSizeControl, PATH_SIZES, DEFAULT_PATH_SIZE, parsePathSize, type PathSizeKey } from "@/components/perf/pathSize";
import { PathPanel } from "./PathPanel";
import { OpenInChartsButton } from "@/components/OpenInChartsButton";
import { AlertMeButton } from "@/components/AlertMeButton";
import { useAlertApplyWithSpec, peekAlertApply } from "@/lib/alerts";
import { alertMetricOf } from "@/lib/alertApplyMetric";
import { useGroupScope } from "@/lib/useGroupScope";
import { GroupBlankNote, GroupRunNote, GroupScopeSlot } from "@/components/GroupScopeSlot";
import { loadPerfGroupRows, type PerfGroupView } from "@/lib/perfGroupRows";
import { basketOutsiders, basketSymbolOf } from "@/lib/basketMembers";
// Metric runs (docs/metric-expansion-plan.md M1): Seasonal Patterns / Upcoming / path /
// Seasonal Rank / their group calls run on any metric; the other views stay on price (M2).
import MetricChangeControl from "@/components/MetricChangeControl";
import { metricView, withBar, isCoarse, PRICE_VIEW, changeTone, fmtChange, groupWords, swCtxOf, heatSpan, monthlyHitWording, type MetricView } from "@/lib/metricView";
import { periodStartDate } from "@shared/periodStart";
import { resampleBars, parseBarMode, BAR_MODES, barsFor, horizonBars, type BarMode } from "@shared/barMode";
import { normalizeMetricParam, parseChangeParam, type ChangeMode } from "@shared/metricChange";
import { classifyDensity, densityGate, type DensityInfo, type GateResult } from "@shared/metricDensity";
import { excessVsOthersLevelBars } from "@/lib/excessBars";
// M2: Periods / Quarterly / Monthly / Event Returns / Regimes on any metric too.
import { touchLabel, yearsCol, lastCloseCol, type PerfColCtx } from "@/lib/perfGridColumns";
import { basketWeightedMetricSeries } from "@/lib/basketMetricSeries";

/** Default "touched +X" threshold per change unit (Monthly › Hit): 3% / 25bp / 0.25pp / 1 own unit. */
const TOUCH_DEFAULT: Record<MetricView["unit"], string> = { "%": "3", bp: "25", pp: "0.25", "": "1" };
/** Smallest threshold the box accepts, per unit (price keeps its old 0.5% floor). */
const TOUCH_MIN: Record<MetricView["unit"], number> = { "%": 0.5, bp: 1, pp: 0.01, "": 0 };
/** Majority verdict over a sample of density gates (ties → the stricter), as M1. */
function majorityGate(gates: GateResult[]): GateResult | null {
  if (!gates.length) return null;
  const rank = { block: 2, warn: 1, allow: 0 } as const;
  const count = (v: GateResult["verdict"]) => gates.filter((g) => g.verdict === v).length;
  const best = (["block", "warn", "allow"] as const).reduce((a, v) => (count(v) > count(a) || (count(v) === count(a) && rank[v] > rank[a]) ? v : a), "allow" as GateResult["verdict"]);
  return gates.find((g) => g.verdict === best) ?? gates[0];
}
const SEASONAL_ALERT_KEY = "page:seasonal-upcoming";
/** Windows the server keeps per side for the page's filters to pick from. */
const SEASONAL_POOL = 30;

// ─── Types ───────────────────────────────────────────────────────────────────



// ─── Helpers ─────────────────────────────────────────────────────────────────

const LOOKAHEAD_OPTIONS = [
  { label: "2 weeks", days: 14 },
  { label: "30 days", days: 30 },
  { label: "60 days", days: 60 },
  { label: "90 days", days: 90 },
];

const EVENT_TYPE_LABELS: Record<string, string> = {
  earnings: "Post-Earnings",
  ex_div: "Post-Ex-Div",
  CPI: "CPI",
  NFP: "NFP",
  FOMC: "FOMC",
  GDP: "GDP",
};

const PERIOD_COLUMNS = ["1W", "1M", "3M", "6M", "12M"];
const QUARTER_COLUMNS = ["Q1", "Q2", "Q3", "Q4"];
/** Monthly view statistic -> row field suffix (Jan, JanMed, JanWin, JanRel, JanRelMed, JanHit). */
const MONTHLY_STAT_SUFFIX = { avg: "", med: "Med", win: "Win", rel: "Rel", relMed: "RelMed", hit: "Hit" } as const;
/** Quarterly view statistic -> row field suffix (Q1, Q1Med, Q1Rel, Q1RelMed). */
const QUARTER_STAT_SUFFIX = { avg: "", med: "Med", rel: "Rel", relMed: "RelMed" } as const;
const QUARTER_STAT_LABEL = { avg: "Avg", med: "Median", rel: "vs Subind", relMed: "Median vs Subind" } as const;

// ─── Basket / pair composite rows ─────────────────────────────────────────────
// Baskets and pairs appear as synthetic rows in the periods / seasonality / monthly views.
// The builders live in lib/perfCompositeRows (shared with workers/perfComposite.worker.ts).

/** In-window paths for one window of a row: composites from their bars here,
 *  single names from the server (same pricing as their scan). */
async function loadSeasonalPaths(
  row: { ticker: string; isBasket?: boolean; isPair?: boolean },
  w: SeasonalWindow,
  barsByName: Record<string, BasketBar[]> | undefined,
  /** The page's metric + change mode (price = the old request, no extra params). */
  mv: MetricView = PRICE_VIEW,
): Promise<SeasonalPaths> {
  const days = w.calendarDays ?? 30;
  if (row.isBasket || row.isPair) {
    const daily = barsByName?.[row.ticker];
    if (!daily?.length) throw new Error("This composite's bars aren't loaded yet");
    // The table's bars (barsByName holds daily closes).
    const bars = mv.bar ? resampleBars(daily, mv.bar) : daily;
    const { years, asOf, returnFor } = barsSeasonalPricing(bars, mv);
    return seasonalWindowPaths(years, returnFor, w.startMMDD, days, asOf);
  }
  const res = await fetch(`/api/performance/seasonal-path?${new URLSearchParams({ ticker: row.ticker, start: w.startMMDD, days: String(days), ...mv.params })}`);
  if (!res.ok) throw new Error((await res.json().catch(() => null))?.error ?? `seasonal-path ${res.status}`);
  return res.json();
}

/** A pair's daily A ÷ B bars from its legs' closes ([] when a leg has none). */
function ratioOfLegs(series: ReadonlyMap<string, LegPoint[]>, legs: readonly [string, string] | null): BasketBar[] {
  const sa = legs ? series.get(legs[0]) : undefined;
  const sb = legs ? series.get(legs[1]) : undefined;
  return sa?.length && sb?.length ? ratioBars(sa, sb) : [];
}

// ─── Upcoming Windows Panel ───────────────────────────────────────────────────

type UpcomingSortKey = "starts" | "avg" | "median" | "win" | "n" | "t" | "ticker" | "status" | "name" | "dir" | "window" | "now" | "course" | "rest";

/** Return so far of a live window (start → last close); null when not live / not priced yet. */
const nowReturn = (r: any): number | null => (r.isActive ? r.window.current?.ret ?? null : null);

/** `data` = the visible rows (filters / rank / Show N applied); `scan` + `view`
 *  go into an alert's spec so the nightly run sees the same windows. */
function UpcomingWindowsPanel({ data, scan, view, barsByName, basketIdByName, showPaths = false, mv = PRICE_VIEW, alertRestore, onAlertRestored, updating = false }: {
  /** Rows still rebuilding: the live tally shows "updating…". */
  updating?: boolean;
  data: SeasonalPatternRow[]; scan: SeasonalScanOpts; view: SeasonalView;
  /** A Seasonality alert's panel config, held by the page until this panel applies it (the
   *  page consumes the alert because the metric lives there, and a metric switch reloads —
   *  unmounting this panel — before it can apply). */
  alertRestore?: unknown;
  onAlertRestored?: () => void;
  /** The page's metric + change mode (docs/metric-expansion-plan.md M1): units, words, colours. */
  mv?: MetricView;
  /** Path sparkline column (each window's average path). */
  showPaths?: boolean;
  /** Basket name → id, so basket rows can open as `BASKET:<id>` on Charts. */
  basketIdByName?: ReadonlyMap<string, string>;
  /** Composite (basket / pair) bars, for their in-window path charts. */
  barsByName?: Record<string, BasketBar[]>;
}) {
  const { minDays, maxDays } = scan;
  // Row whose in-window path panel is open (one at a time).
  const [openPath, setOpenPath] = useState<string | null>(null);
  useExpandedSync("perf-path", openPath, setOpenPath);
  const [lookaheadDays, setLookaheadDays] = useState(30);
  const [collapsed, setCollapsed] = useState(false);
  const [tall, setTall] = useState(false);
  const [dirFilter, setDirFilter] = useState<"all" | "bullish" | "bearish">("all");
  const [search, setSearch] = useState("");
  // Default order: active first, then soonest start (the original behavior).
  const [sortKey, setSortKey] = useState<UpcomingSortKey>("starts");
  const [sortAsc, setSortAsc] = useState(true);

  const today = useMemo(() => {
    const d = new Date();
    d.setHours(0, 0, 0, 0);
    return d;
  }, []);

  // Header / filter text follows the metric (unit + direction words); price = the old text.
  const swc = useMemo(() => swCtxOf(mv), [mv]);
  const upGreenDir = (dir: string) => (dir === "bullish") === mv.upGreen;
  const upcomingCols = useMemo<FilterColumn<any>[]>(() => [
    { key: "status", type: "cat", label: "Status", get: (r) => (r.isActive ? "Live" : r.daysUntilEnd < 0 ? "Ended" : "Soon") },
    { key: "ticker", type: "text", label: "Ticker", get: (r) => r.ticker },
    { key: "name", type: "text", label: "Name", get: (r) => r.name },
    { key: "dir", type: "cat", label: swFilterLabel("dir", swc), get: (r) => (r.direction === "bullish" ? mv.words.up : mv.words.down) },
    { key: "window", type: "text", label: swFilterLabel("window", swc), get: (r) => `${r.window.startLabel} → ${r.window.endLabel}` },
    { key: "starts", type: "num", label: swFilterLabel("starts", swc), get: (r) => r.daysUntilStart },
    { key: "now", type: "num", label: swFilterLabel("now", swc), get: (r) => nowReturn(r) },
    { key: "course", type: "num", label: swFilterLabel("course", swc), get: (r) => courseShare(r.window.course) },
    { key: "rest", type: "num", label: swFilterLabel("rest", swc), get: (r) => r.window.course?.restMean ?? null },
    { key: "avg", type: "num", label: swFilterLabel("avg", swc), get: (r) => r.window.avgReturn },
    { key: "median", type: "num", label: swFilterLabel("med", swc), get: (r) => r.window.medianReturn },
    { key: "win", type: "num", label: swFilterLabel("win", swc), get: (r) => r.window.winRate },
    { key: "n", type: "num", label: swFilterLabel("n", swc), get: (r) => r.window.years },
    { key: "t", type: "num", label: swFilterLabel("t", swc), get: (r) => r.window.tStat },
  ], [swc, mv.words.up, mv.words.down]);
  const cfUp = useColumnFilters(upcomingCols, { persistKey: "perf-upcoming" });

  // Workspace save/restore for this panel's own controls (mounted only in the
  // Seasonal Patterns view, so it registers its own key).
  const serializeUpcoming = useCallback(() => ({
    lookaheadDays, collapsed, tall, dirFilter, search, sortKey, sortAsc, colFilters: cfUp.filters,
  }), [lookaheadDays, collapsed, tall, dirFilter, search, sortKey, sortAsc, cfUp.filters]);
  const restoreUpcoming = useCallback((s: any) => {
    if (!s) return;
    if (typeof s.lookaheadDays === "number" && Number.isFinite(s.lookaheadDays)) setLookaheadDays(s.lookaheadDays);
    if (typeof s.collapsed === "boolean") setCollapsed(s.collapsed);
    if (typeof s.tall === "boolean") setTall(s.tall);
    if (s.dirFilter === "all" || s.dirFilter === "bullish" || s.dirFilter === "bearish") setDirFilter(s.dirFilter);
    if (typeof s.search === "string") setSearch(s.search);
    if (typeof s.sortKey === "string") setSortKey(s.sortKey as UpcomingSortKey);
    if (typeof s.sortAsc === "boolean") setSortAsc(s.sortAsc);
    if (s.colFilters !== undefined) cfUp.setAll(s.colFilters);
  }, [cfUp.setAll]);
  useWorkspaceTab("event-lab:perf:upcoming", serializeUpcoming, restoreUpcoming);
  // Opened from a Seasonality alert: the page took the alert (useAlertApply there) and set the
  // metric; apply the panel's own settings once this panel is mounted on the reloaded data.
  useEffect(() => {
    if (alertRestore == null) return;
    restoreUpcoming(alertRestore);
    onAlertRestored?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [alertRestore]);

  // Pre-column-filter pool (lookahead + direction + search applied).
  const baseWindows = useMemo(() => {
    let filtered: any[] = seasonalWindowPool(data, today, lookaheadDays, dirFilter);
    const q = search.trim().toLowerCase();
    if (q) {
      filtered = filtered.filter(
        (r) => r.ticker.toLowerCase().includes(q) || (r.name || "").toLowerCase().includes(q)
      );
    }
    return filtered;
  }, [data, today, lookaheadDays, dirFilter, search]);

  const windows = useMemo(() => {
    const filtered = cfUp.apply(baseWindows).slice();
    const val = (r: any): number | string => {
      switch (sortKey) {
        case "ticker": return r.ticker;
        case "name": return r.name ?? "";
        case "dir": return r.direction ?? "";
        case "window": return r.window.startLabel ?? "";
        // Live (2) → Soon/upcoming (1) → Ended (0); asc reverses.
        case "status": return r.isActive ? 2 : r.daysUntilEnd < 0 ? 0 : 1;
        case "avg": return r.window.avgReturn;
        case "median": return r.window.medianReturn ?? r.window.avgReturn;
        case "win": return r.window.winRate;
        case "n": return r.window.years;
        case "t": return r.window.tStat;
        case "now": return nowReturn(r) ?? Number.NaN;
        case "course": return courseShare(r.window.course) ?? Number.NaN;
        case "rest": return r.window.course?.restMean ?? Number.NaN;
        default: return r.daysUntilStart;
      }
    };
    return filtered.sort((a, b) => {
      // Active windows always float to the top under the default sort.
      if (sortKey === "starts") {
        if (a.isActive !== b.isActive) return a.isActive ? -1 : 1;
      }
      const av = val(a), bv = val(b);
      // Non-live rows (no Now value) sink whatever the direction.
      if (typeof av === "number" && Number.isNaN(av)) return typeof bv === "number" && Number.isNaN(bv) ? 0 : 1;
      if (typeof bv === "number" && Number.isNaN(bv)) return -1;
      const cmp = typeof av === "string" ? av.localeCompare(bv as string) : (av as number) - (bv as number);
      return sortAsc ? cmp : -cmp;
    });
  }, [baseWindows, cfUp.apply, sortKey, sortAsc]);
  // Every window, in table order (no cap: docs/eventlab-path-sparklines-plan.md S1).
  const upSparkItems = useMemo(() => (showPaths ? windows.map((r: any) => ({ key: `${r.ticker}|${r.window.startMMDD}|${r.window.calendarDays}`, row: r, startMMDD: r.window.startMMDD, days: r.window.calendarDays ?? 30 })) : []), [showPaths, windows]);
  // Sparkline click → the large pop-up; ← / → step through the windows in table order.
  const upKey = (r: any) => `${r.ticker}|${r.direction}|${r.window.startMMDD}|${r.window.calendarDays}`;
  const [upDlg, setUpDlg] = useState<string | null>(null);
  const upDlgIdx = upDlg ? windows.findIndex((r: any) => upKey(r) === upDlg) : -1;
  const stepUpDlg = useCallback((dir: -1 | 1) => setUpDlg((cur) => {
    const i = cur ? windows.findIndex((r: any) => upKey(r) === cur) : -1;
    const nx = i >= 0 ? windows[i + dir] : undefined;
    return nx ? upKey(nx) : cur;
  }), [windows]); // eslint-disable-line react-hooks/exhaustive-deps
  const upFmt = (v: number) => (mv.isPrice ? `${v >= 0 ? "+" : ""}${v.toFixed(1)}%` : fmtChange(v, mv.unit, 1));
  /** A window's in-window path panel (inline under the row, or inside the pop-up). */
  const upPanel = (row: any, variant: "inline" | "dialog") => {
    const plainTicker = !row.ticker.includes("/") && !row.isBasket && !row.isPair && !(row.name || "").startsWith("Basket");
    const comp = plainTicker ? null : compositeChartSymbol(row, basketIdByName);
    return (
      <SeasonalPathPanel
        ticker={row.ticker}
        name={row.name}
        window={row.window}
        direction={row.direction}
        unit={mv.unit}
        bar={mv.bar} metricKey={mv.isPrice ? "" : `${mv.metric}|${mv.mode}`}
        load={() => loadSeasonalPaths(row, row.window, barsByName, mv)}
        chartSymbol={plainTicker || row.ticker.includes("/") ? row.ticker : comp?.sym}
        onOpenCharts={plainTicker ? () => navigateToTicker(row.ticker) : undefined}
        onClose={() => (variant === "dialog" ? setUpDlg(null) : setOpenPath(null))}
        variant={variant}
        onExpand={variant === "inline" ? () => { setOpenPath(null); setUpDlg(upKey(row)); } : undefined}
      />
    );
  };
  const upSparks = useSeasonalSparksLive(upSparkItems, barsByName, showPaths, mv.metric, mv.isPrice ? undefined : { mode: mv.mode, scale: mv.spec.scale }, mv.bar);
  // Windowing (only rows near the view are on the page). The first render, before the saved
  // search / column filters restore, used to draw every upcoming window — 1,845 rows, ~80k
  // elements — for one frame on switching to Seasonal Patterns. Heights: a measured row, plus
  // the measured open path panel; measured one frame after the commit.
  const upBodyRef = useRef<HTMLTableSectionElement | null>(null);
  const [upRowH, setUpRowH] = useState(31);
  const [upPanelH, setUpPanelH] = useState(430);
  useEffect(() => {
    const raf = requestAnimationFrame(() => {
      const tb = upBodyRef.current;
      if (!tb) return;
      const tr = tb.querySelector("tr[data-urow]") as HTMLElement | null;
      if (tr) { const h = Math.round(tr.getBoundingClientRect().height); if (h > 10 && Math.abs(h - upRowH) > 1) setUpRowH(h); }
      const pr = tb.querySelector("tr[data-upanel]") as HTMLElement | null;
      if (pr) { const h = Math.round(pr.getBoundingClientRect().height); if (h > 50 && Math.abs(h - upPanelH) > 4) setUpPanelH(h); }
    });
    return () => cancelAnimationFrame(raf);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [windows.length > 0, showPaths, openPath, collapsed]);
  const upHeights = useMemo(() => windows.map((r: any) => upRowH + (openPath === upKey(r) ? upPanelH : 0)), [windows, upRowH, upPanelH, openPath]);

  const activeCount = windows.filter((w) => w.isActive).length;
  const upcomingCount = windows.filter((w) => !w.isActive && w.daysUntilStart > 0).length;

  const handleSort = (key: UpcomingSortKey) => {
    if (sortKey === key) setSortAsc(!sortAsc);
    // Numbers default to descending (biggest edge first), text/date ascending.
    else { setSortKey(key); setSortAsc(key === "starts" || key === "ticker" || key === "name" || key === "dir" || key === "window"); }
  };

  // Call-style ({sortableTh(...)}), not <SortableTh/>: a component declared in
  // the render body remounts every render and would close the filter popover.
  // Window-stat headers come from lib/seasonalWindowColumns (pass the concept for a hover definition).
  const sortableTh = (k: UpcomingSortKey, label: string, className?: string, concept?: SwConcept) => (
    <th
      key={k}
      className={`px-2 py-1 text-[10px] font-medium text-muted-foreground cursor-pointer select-none hover:text-foreground whitespace-nowrap ${className || ""}`}
      onClick={() => handleSort(k)}
      data-testid={`upcoming-sort-${k}`}
    >
      <span className="inline-flex items-center gap-1">
        {concept ? <Hinted id={`upcoming-col-${k}`} hint={swHint(concept, swc)} span><span className="whitespace-normal">{label}</span></Hinted> : label}{sortKey === k ? (sortAsc ? " ▲" : " ▼") : ""}
        <ColumnFilterButton cf={cfUp} columnKey={k} rows={baseWindows} />
      </span>
    </th>
  );

  return (
    <div className="border-b border-border bg-card/50" data-testid="upcoming-windows-section">
      <SectionHeader
        title="Upcoming Windows"
        tone="blue"
        collapsed={collapsed}
        onToggle={() => setCollapsed(!collapsed)}
        testId="upcoming-windows-header"
        badges={
          <>
            {activeCount > 0 && <Badge tone="amber">{activeCount} active now</Badge>}
            {upcomingCount > 0 && <Badge tone="blue">{upcomingCount} upcoming</Badge>}
            {baseWindows.length === 0 && <span className="text-[10px] text-muted-foreground">None in range</span>}
          </>
        }
        subtitle="windows live now or starting soon · Now = return so far on live windows"
        right={
          <AlertMeButton
            screenId="seasonal-upcoming"
            route="/performance"
            defaultName={`Seasonality${mv.isPrice ? "" : ` (${mv.metric})`} · ${dirFilter === "all" ? "windows" : `${(dirFilter === "bullish" ? mv.words.up : mv.words.down).toLowerCase()} windows`} · next ${lookaheadDays}d`}
            getSpec={() => {
              const tickers = [...new Set(data.map((r) => r.ticker))];
              if (tickers.length === 0) return { error: "No seasonal pattern rows in scope." };
              return {
                // The page's scan + window filters / rank / Show N, so the
                // nightly run reports the same windows this table lists.
                // Metric runs add metric / change / unit / words (absent = price, so older alerts are unchanged).
                spec: { tickers, minYears: scan.minYears, minDays, maxDays, steps: scan.steps, grid: scan.grid, top: scan.top, distinct: scan.distinct, view, lookaheadDays, dirFilter,
                  ...(mv.isPrice ? {} : { metric: mv.metric, change: mv.mode, unit: mv.unit, words: { up: mv.words.up, down: mv.words.down } }),
                  // Weekly / monthly bars (absent = daily, every alert saved before 2026-11-20).
                  ...(isCoarse(mv) ? { bar: mv.bar } : {}) },
                summary: `Every night: check ${tickers.length} names and report ${dirFilter === "all" ? "" : `${(dirFilter === "bullish" ? mv.words.up : mv.words.down).toLowerCase()} `}seasonal windows${mv.isPrice ? "" : ` in ${mv.label}`} that go live or start within ${lookaheadDays} days.`,
              };
            }}
            presetKey={SEASONAL_ALERT_KEY}
            // The run's metric too (absent = price), so the alert reopens the page on it.
            getConfig={() => ({ ...serializeUpcoming(), ...(mv.isPrice ? {} : { metric: mv.metric, changeMode: mv.mode }), ...(isCoarse(mv) ? { barMode: mv.bar } : {}) })}
            testIdPrefix="seasonal-alert"
          />
        }
      />

      {!collapsed && (
        <div className="px-3 pb-2">
          <div className="flex items-center gap-2 mb-1.5 flex-wrap">
            <div className="flex items-center bg-muted rounded p-0.5">
              {LOOKAHEAD_OPTIONS.map((opt) => (
                <button
                  key={opt.days}
                  className={`px-2 py-0.5 text-[10px] font-medium rounded transition-colors ${
                    lookaheadDays === opt.days
                      ? "bg-background text-foreground shadow-sm"
                      : "text-muted-foreground hover:text-foreground"
                  }`}
                  onClick={() => setLookaheadDays(opt.days)}
                >
                  {opt.label}
                </button>
              ))}
            </div>
            <div className="flex items-center bg-muted rounded p-0.5">
              {(["all", "bullish", "bearish"] as const).map((d) => (
                <button
                  key={d}
                  className={`px-2 py-0.5 text-[10px] font-medium rounded transition-colors ${
                    dirFilter === d
                      ? d === "all"
                        ? "bg-background text-foreground shadow-sm"
                        : upGreenDir(d)
                        ? "bg-emerald-600/30 text-emerald-800 dark:text-emerald-400 shadow-sm"
                        : "bg-red-600/30 text-red-800 dark:text-red-400 shadow-sm"
                      : "text-muted-foreground hover:text-foreground"
                  }`}
                  onClick={() => setDirFilter(d)}
                >
                  {d === "all" ? "All" : d === "bullish" ? mv.words.up : mv.words.down}
                </button>
              ))}
            </div>
            <div className="relative flex items-center">
              <Search className="absolute left-1.5 w-3 h-3 text-muted-foreground pointer-events-none" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Filter ticker/name…"
                className="h-6 pl-6 pr-6 text-[10px] bg-background border border-border rounded w-[150px] focus:outline-none focus:ring-1 focus:ring-primary"
                data-testid="upcoming-windows-search"
              />
              {search && (
                <button
                  className="absolute right-1 p-0.5 text-muted-foreground hover:text-foreground"
                  onClick={() => setSearch("")}
                  aria-label="Clear filter"
                >
                  <X className="w-3 h-3" />
                </button>
              )}
            </div>
            <button
              className={`px-2 py-0.5 text-[10px] font-medium rounded border transition-colors ${
                tall ? "border-primary/50 bg-primary/10 text-primary" : "border-border text-muted-foreground hover:text-foreground"
              }`}
              onClick={() => setTall((v) => !v)}
              title="Toggle a taller list"
              data-testid="upcoming-windows-tall"
            >
              {tall ? "Compact" : "Expand"}
            </button>
            <LiveTally counts={tallyLive(windows.map((r: any) => (r.isActive ? liveTrack(r.window, r.direction === "bullish") : null)))} testId="upcoming-live-tally" updating={updating} />
            <span className="text-[10px] text-muted-foreground ml-auto">
              {windows.length} window{windows.length !== 1 ? "s" : ""} · click a row for its in-window path · click a ticker for Charts
            </span>
          </div>

          <ColumnFilterBar cf={cfUp} shown={windows.length} total={baseWindows.length} className="mb-1.5" />
          {baseWindows.length > 0 ? (
            <TableWindow
              count={windows.length}
              heights={upHeights}
              threshold={150}
              maxHeight={Math.round((typeof window === "undefined" ? 900 : window.innerHeight) * (tall || openPath ? 0.7 : 0.38))}
              className="rounded border border-border/50"
              testId="upcoming-windows-window"
            >{(win) => (
              <table className="w-full text-xs" data-testid="upcoming-windows-table">
                <thead className="sticky top-0 bg-card border-b border-border/50 z-20 [&_th]:bg-card">
                  <tr>
                    {sortableTh("status", "Status", "text-left w-12")}
                    {sortableTh("ticker", "Ticker", "text-left w-16")}
                    {sortableTh("name", "Name", "text-left")}
                    {sortableTh("dir", swHeader("dir", swc), "text-left w-10", "dir")}
                    {sortableTh("window", swHeader("window", swc), "text-left", "window")}
                    {showPaths && <th className="px-1 py-1.5 text-[10px] font-medium text-muted-foreground text-left" data-testid="upcoming-path-col"><Hinted id="upcoming-col-path" span hint={{ does: "Average path through the window across finished years.", read: `Ends on the ${swHeader("avg", swc)} value. Click a row for every year's path.` }}><span>Path</span></Hinted></th>}
                    {sortableTh("starts", swHeader("starts", swc), "text-right w-20", "starts")}
                    {sortableTh("now", swHeader("now", swc), "text-right w-16", "now")}
                    {sortableTh("course", swHeader("course", swc), "text-right w-16", "course")}
                    {sortableTh("rest", swHeader("rest", swc), "text-right w-14", "rest")}
                    {sortableTh("avg", swHeader("avg", swc), "text-right w-14", "avg")}
                    {sortableTh("median", swHeader("med", swc), "text-right w-14", "med")}
                    {sortableTh("win", swHeader("win", swc), "text-right w-12", "win")}
                    {sortableTh("n", swHeader("n", swc), "text-right w-8", "n")}
                    {sortableTh("t", swHeader("t", swc), "text-right w-12", "t")}
                  </tr>
                </thead>
                <tbody ref={upBodyRef}>
                  <SpacerRow height={win.padTop} colSpan={16} />
                  {windows.slice(win.start, win.end).map((row, k) => {
                    const idx = win.start + k;
                    const ended = !row.isActive && row.daysUntilEnd < 0;
                    const plainTicker = !row.ticker.includes("/") && !(row as any).isBasket && !(row as any).isPair && !(row.name || "").startsWith("Basket");
                    // Plain names open Charts on click; composites get the icon.
                    const comp = plainTicker ? null : compositeChartSymbol(row as any, basketIdByName);
                    const pathKey = `${row.ticker}|${row.direction}|${row.window.startMMDD}|${row.window.calendarDays}`;
                    const isOpen = openPath === pathKey;
                    const track = row.isActive ? liveTrack(row.window, row.direction === "bullish") ?? "live" : null;
                    return (
                    <Fragment key={`${row.ticker}-${row.direction}-${row.window.startMMDD}-${row.window.endMMDD}-${idx}`}>
                    <tr
                      className={`border-b border-border/20 transition-colors cursor-pointer ${rowHoverClass(track, { hover: "hover:bg-accent/30", open: "bg-accent/40" }, isOpen)}`}
                      onClick={() => setOpenPath(isOpen ? null : pathKey)}
                      title={track ? LIVE_TITLE[track] : isOpen ? "Hide the in-window path" : "Show how this window's move unfolds day by day"}
                      data-live={track ?? undefined}
                      data-urow=""
                      data-testid={`upcoming-row-${row.ticker}-${idx}`}
                      aria-expanded={isOpen}
                    >
                      <td className="px-2 py-1">
                        {row.isActive ? (
                          <span className="inline-flex items-center gap-0.5 text-[10px] font-medium text-amber-400">
                            <span className="w-1.5 h-1.5 rounded-full bg-amber-400 animate-pulse" />
                            Live
                          </span>
                        ) : ended ? (
                          <span className="text-[10px] text-muted-foreground dark:text-muted-foreground/85">Ended</span>
                        ) : (
                          <span className="text-[10px] text-blue-400">Soon</span>
                        )}
                      </td>
                      <td className="px-2 py-1 font-mono font-semibold whitespace-nowrap">
                        <span className="text-muted-foreground mr-1 text-[9px]">{isOpen ? "▾" : "▸"}</span>
                        <span
                          className={plainTicker ? "hover:underline" : ""}
                          onClick={(e) => { if (plainTicker) { e.stopPropagation(); navigateToTicker(row.ticker); } }}
                          title={plainTicker ? `Open ${row.ticker} in Charts` : undefined}
                        >
                          {row.ticker}
                        </span>
                        <PeriodChartsButton symbol={plainTicker || row.ticker.includes("/") ? row.ticker : comp?.sym} label={`${row.ticker} · ${row.window.startLabel} → ${row.window.endLabel} (${row.direction})`} source="Event Lab · Seasonal" bullish={row.direction === "bullish"} load={() => loadSeasonalPaths(row, row.window, barsByName, mv)} className="ml-1.5" testId={`upcoming-period-${row.ticker}-${idx}`} />
                        {comp && (
                          <OpenInChartsButton
                            ticker={comp.sym}
                            label={comp.label}
                            source="Event Lab · Seasonal"
                            testId={`upcoming-open-charts-${row.ticker}-${idx}`}
                            className="ml-1.5"
                          />
                        )}
                      </td>
                      <td className="px-2 py-1 text-muted-foreground truncate max-w-[160px]" title={row.name}>{row.name}</td>
                      <td className="px-2 py-1" title={row.direction === "bullish" ? mv.words.up : mv.words.down}>
                        {row.direction === "bullish" ? (
                          <span className={`w-3 h-3 ${upGreenDir("bullish") ? "text-emerald-400" : "text-red-400"}`}>▲</span>
                        ) : (
                          <TrendingDown className={`w-3 h-3 ${upGreenDir("bearish") ? "text-emerald-400" : "text-red-400"}`} />
                        )}
                      </td>
                      <td className="px-2 py-1 whitespace-nowrap">
                        <span className={upGreenDir(row.direction) ? "text-emerald-400 font-medium" : "text-red-400 font-medium"}>
                          {row.window.startLabel}
                        </span>
                        <span className="text-muted-foreground mx-0.5">→</span>
                        <span className={upGreenDir(row.direction) ? "text-emerald-400 font-medium" : "text-red-400 font-medium"}>
                          {row.window.endLabel}
                        </span>
                      </td>
                      {showPaths && (() => {
                        const dd = row.window.calendarDays ?? 30;
                        return (
                          <td className="px-1 py-1">
                            <SparkCell
                              id={`${row.ticker}|${row.window.startMMDD}|${row.window.calendarDays}`}
                              q={upSparks}
                              testId={`upcoming-spark-${row.ticker}-${idx}`}
                              none="No finished years for this window"
                              render={(v) => (
                                <Sparkline values={v.mean} overlay={v.live} invert={row.direction !== "bullish"} fmt={upFmt}
                                  labelAt={(i) => `day ${Math.round((i / (v.mean.length - 1)) * dd)}`} testId={`upcoming-spark-${row.ticker}-${idx}`}
                                  onClick={() => setUpDlg(upKey(row))}
                                  title={`${row.ticker} · ${row.window.startLabel} → ${row.window.endLabel} (${dd} days, ${row.direction})`} />
                              )}
                            />
                          </td>
                        );
                      })()}
                      <td className="px-2 py-1 text-right font-mono tabular-nums whitespace-nowrap">
                        {row.isActive ? (
                          <span className="text-amber-400">{row.daysUntilEnd}d left</span>
                        ) : ended ? (
                          <span className="text-muted-foreground">Ended {Math.abs(row.daysUntilEnd)}d ago</span>
                        ) : (
                          <span className="text-blue-400">In {row.daysUntilStart}d</span>
                        )}
                      </td>
                      <td className="px-2 py-1 text-right whitespace-nowrap" data-testid={`upcoming-now-${row.ticker}-${idx}`}>
                        {(() => {
                          if (!row.isActive) return <span className="text-muted-foreground dark:text-muted-foreground/85">—</span>;
                          const c = row.window.current;
                          if (!c || c.ret == null) {
                            return <span className="text-muted-foreground" title={c ? `Started ${c.start}; no close after the start yet` : "No close inside this window yet (the last close is before its start)"}>—</span>;
                          }
                          const bull = row.direction === "bullish";
                          const onTrack = bull ? c.ret > 0 : c.ret < 0;
                          return (
                            <span
                              className={`font-mono tabular-nums ${changeTone(c.ret, mv.upGreen)}`}
                              title={mv.isPrice
                                ? `Return so far: ${c.start} → ${c.asOf} close (${c.daysIn} of ${row.window.calendarDays ?? "?"} days). Window average ${row.window.avgReturn >= 0 ? "+" : ""}${row.window.avgReturn.toFixed(2)}%. ${onTrack ? "Moving the pattern's way." : "Moving against the pattern so far."}`
                                : `Change in ${mv.metric} so far: ${c.start} → ${c.asOf} (${c.daysIn} of ${row.window.calendarDays ?? "?"} days). Window average ${fmtChange(row.window.avgReturn, mv.unit)}. ${onTrack ? "Moving the pattern's way." : "Moving against the pattern so far."}`}
                            >
                              {fmtChange(c.ret, mv.unit, 2)}
                              {onTrack ? <span className="ml-0.5 text-[9px] text-emerald-400">✓</span> : <span className="ml-1 px-1 rounded bg-yellow-400/25 text-yellow-900 dark:text-yellow-300 text-[9px] font-semibold" data-testid={`upcoming-against-${row.ticker}-${idx}`}>against</span>}
                            </span>
                          );
                        })()}
                      </td>
                      <td className="px-2 py-1 text-right whitespace-nowrap" data-testid={`upcoming-course-${row.ticker}-${idx}`}>
                        {row.isActive && row.window.course ? <CourseBadge course={row.window.course} bull={row.direction === "bullish"} compact unit={mv.unit} /> : <span className="text-muted-foreground dark:text-muted-foreground/85">—</span>}
                      </td>
                      <td className="px-2 py-1 text-right" data-testid={`upcoming-rest-${row.ticker}-${idx}`}>
                        {row.isActive ? <CourseRest course={row.window.course} bull={row.direction === "bullish"} unit={mv.unit} /> : <span className="text-muted-foreground dark:text-muted-foreground/85">—</span>}
                      </td>
                      <td className="px-2 py-1 text-right">
                        <span className={`font-mono tabular-nums ${(row.window.avgReturn > 0) === mv.upGreen ? "text-emerald-400" : "text-red-400"}`}>
                          {fmtChange(row.window.avgReturn, mv.unit, 2)}
                        </span>
                      </td>
                      <td className="px-2 py-1 text-right">
                        {row.window.medianReturn != null ? (
                          <span className={`font-mono tabular-nums ${(row.window.medianReturn > 0) === mv.upGreen ? "text-emerald-400" : "text-red-400"}`}>
                            {fmtChange(row.window.medianReturn, mv.unit, 2)}
                          </span>
                        ) : (
                          <span className="text-muted-foreground">-</span>
                        )}
                      </td>
                      <td className="px-2 py-1 text-right font-mono tabular-nums text-foreground">
                        {row.window.winRate.toFixed(0)}%
                      </td>
                      <td className="px-2 py-1 text-right font-mono tabular-nums text-muted-foreground">
                        {row.window.years}
                      </td>
                      <td className="px-2 py-1 text-right font-mono tabular-nums text-muted-foreground">
                        {row.window.tStat.toFixed(2)}
                      </td>
                    </tr>
                    {isOpen && (
                      <tr className="border-b border-border/40" data-upanel="">
                        <td colSpan={13} className="p-0">
                          {upPanel(row, "inline")}
                        </td>
                      </tr>
                    )}
                    </Fragment>
                    );
                  })}
                  <SpacerRow height={win.padBottom} colSpan={16} />
                  {windows.length === 0 && (
                    <tr>
                      <td colSpan={13} className="text-center py-3 text-[11px] text-muted-foreground">
                        No rows match the column filters.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            )}</TableWindow>
          ) : (
            <div className="text-center py-3 text-[11px] text-muted-foreground">
              {search.trim()
                ? `No windows match "${search.trim()}" within ${lookaheadDays} days`
                : `No seasonal windows starting within ${lookaheadDays} days`}
            </div>
          )}
        </div>
      )}
      {upDlg && upDlgIdx >= 0 && (
        <PathDialog open onClose={() => setUpDlg(null)} index={upDlgIdx} count={windows.length} onStep={stepUpDlg}
          title={`${windows[upDlgIdx].ticker} · ${windows[upDlgIdx].window.startLabel} → ${windows[upDlgIdx].window.endLabel}`}>
          {upPanel(windows[upDlgIdx], "dialog")}
        </PathDialog>
      )}
    </div>
  );
}

// ─── Cell helpers ─────────────────────────────────────────────────────────────

// Metric runs (docs/metric-expansion-plan.md M2): `unit` = the change unit ("%" = price,
// unchanged output) and `upGreen` = a rise is the favourable (green) side (false for multiples).
function ReturnCell({ value, suffix = "%", unit = "%", upGreen = true }: { value: number | null; suffix?: string; unit?: MetricView["unit"]; upGreen?: boolean }) {
  if (value === null) return <span className="text-muted-foreground">-</span>;
  const colorClass = value > 0 ? (upGreen ? "text-emerald-700 dark:text-emerald-500" : "text-red-700 dark:text-red-400") : value < 0 ? (upGreen ? "text-red-700 dark:text-red-400" : "text-emerald-700 dark:text-emerald-500") : "text-foreground";
  return (
    <span className={`font-mono text-xs tabular-nums ${colorClass}`}>
      {unit === "%" ? <>{value > 0 ? "+" : ""}{value.toFixed(2)}{suffix}</> : fmtChange(value, unit, 2)}
    </span>
  );
}

/** Win-rate cell: 0–100%, colored by distance from a coin flip (a metric whose rise is
 *  unfavourable — a multiple — colours a high "% up" red). */
function WinRateCell({ value, upGreen = true }: { value: number | null; upGreen?: boolean }) {
  if (value === null) return <span className="text-muted-foreground">-</span>;
  if (!upGreen) {
    const e = (value - 50) / 50;
    const k = Math.min(1, Math.abs(e) * 1.6) * 0.25;
    const bgI = e > 0 ? `rgba(239, 68, 68, ${k})` : e < 0 ? `rgba(34, 197, 94, ${k})` : "transparent";
    const cls = value >= 65 ? "text-red-400" : value <= 35 ? "text-emerald-400" : "text-foreground";
    return <span className={`font-mono text-xs tabular-nums ${cls} px-1.5 py-0.5 rounded`} style={{ backgroundColor: bgI }}>{Math.round(value)}%</span>;
  }
  const edge = (value - 50) / 50; // -1..1
  const intensity = Math.min(1, Math.abs(edge) * 1.6) * 0.25;
  const bg = edge > 0 ? `rgba(34, 197, 94, ${intensity})` : edge < 0 ? `rgba(239, 68, 68, ${intensity})` : "transparent";
  const colorClass = value >= 65 ? "text-emerald-400" : value <= 35 ? "text-red-400" : "text-foreground";
  return (
    <span className={`font-mono text-xs tabular-nums ${colorClass} px-1.5 py-0.5 rounded`} style={{ backgroundColor: bg }}>
      {Math.round(value)}%
    </span>
  );
}

function HeatCell({ value, unit = "%", upGreen = true }: { value: number | null; unit?: MetricView["unit"]; upGreen?: boolean }) {
  if (value === null) return <span className="text-muted-foreground">-</span>;
  // Saturates at 5% on price (unchanged); 50bp / 0.5pp / 5 own units on a level metric.
  const span = unit === "%" ? 5 : heatSpan(unit);
  const clamped = Math.max(-span, Math.min(span, value)) / span;
  const intensity = Math.abs(clamped) * 0.25;
  const good = (clamped > 0) === upGreen;
  const bg =
    clamped > 0 || clamped < 0
      ? good ? `rgba(34, 197, 94, ${intensity})` : `rgba(239, 68, 68, ${intensity})`
      : "transparent";
  const colorClass = value > 0 || value < 0 ? ((value > 0) === upGreen ? "text-emerald-400" : "text-red-400") : "text-foreground";
  return (
    <span
      className={`font-mono text-xs tabular-nums ${colorClass} px-1.5 py-0.5 rounded`}
      style={{ backgroundColor: bg }}
    >
      {unit === "%" ? <>{value > 0 ? "+" : ""}{value.toFixed(2)}%</> : fmtChange(value, unit, 2)}
    </span>
  );
}

// ─── Sort icon ────────────────────────────────────────────────────────────────

// ─── Main Component ───────────────────────────────────────────────────────────

export default function PerfFamily() {
  const { universeTickers } = useAppContext();
  const basketScope = useBasketScope("reit-viz:basket-scope:performance");
  // A template's exact saved list replaces the live definition (lib/universePin).
  const universePin = useUniversePin();

  // Opened from a Seasonality alert: land on the view whose panel applies it.
  const openedFromAlertRef = useRef(peekAlertApply(SEASONAL_ALERT_KEY));
  const openedFromRegimeAlertRef = useRef(peekAlertApply(REGIME_ALERT_KEY));
  const [viewMode, setViewMode] = useState(() => (openedFromAlertRef.current ? "seasonal-patterns" : openedFromRegimeAlertRef.current ? "regimes" : "periods"));
  const [filters, setFilters] = useState(getDefaultFilters);
  const [manualTickers, setManualTickers] = useState(new Set<string>());
  const [searchText, setSearchText] = useState("");
  const [customStart, setCustomStart] = useState("");
  const [customEnd, setCustomEnd] = useState("");
  const [sortKey, setSortKey] = useState("12M");
  const [sortAsc, setSortAsc] = useState(false);
  const [eventType, setEventType] = useState("earnings");
  const [eventStat, setEventStat] = useState("avg");
  // Seasonal Patterns scan + view settings (Scan settings section).
  const [seasonal, setSeasonal] = useState<SeasonalSettings>(SEASONAL_SETTINGS_DEFAULTS);
  // Seasonal Rank view settings (docs/seasonal-rank-plan.md) — saved with templates / workspaces.
  const [seasonalRank, setSeasonalRank] = useState<SeasonalRankCfg>(SEASONAL_RANK_DEFAULTS);
  const patchSeasonalRank = useCallback((p: Partial<SeasonalRankCfg>) => setSeasonalRank((c) => ({ ...c, ...p })), []);
  // Regimes view settings (docs/macro-regimes-plan.md) — saved with templates / workspaces.
  const [regimeCfg, setRegimeCfg] = useState<RegimeCfg>(REGIME_CFG_DEFAULTS);
  const patchRegime = useCallback((p: Partial<RegimeCfg>) => setRegimeCfg((c) => ({ ...c, ...p })), []);
  // Path charts (docs/perf-path-charts-plan.md): sparkline column + per-cell detail panel.
  const [showPaths, setShowPaths] = useState(true);
  const [pathOpen, setPathOpen] = useState<{ ticker: string; key: string } | null>(null);
  // The large pop-up (docs/eventlab-path-sparklines-plan.md S4) and the sparkline size (S2).
  const [pathDlg, setPathDlg] = useState<{ ticker: string; key: string } | null>(null);
  const [pathSize, setPathSize] = useState<PathSizeKey>(DEFAULT_PATH_SIZE);
  const patchSeasonal = useCallback((p: Partial<SeasonalSettings>) => setSeasonal((s) => ({ ...s, ...p })), []);
  const seasonalScanRaw = useMemo<SeasonalScanOpts>(() => ({
    minYears: seasonal.minYears, minDays: seasonal.minDays, maxDays: seasonal.maxDays,
    steps: seasonal.steps, grid: seasonal.grid, top: SEASONAL_POOL, distinct: seasonal.distinct,
  }), [seasonal.minYears, seasonal.minDays, seasonal.maxDays, seasonal.steps, seasonal.grid, seasonal.distinct]);
  const [settingsCollapsed, setSettingsCollapsed] = usePersistedState("reit-viz:perf-seasonal:settings-collapsed", false);
  const [showBaskets, setShowBaskets] = useState(false);
  // User-defined pair rows ("A/B") — computed like basket composites but on
  // the A/B close ratio, so every view shows the SPREAD's behavior.
  const pairSet = usePairSet("event-lab:perf");
  const { hydrate: hydratePairSet } = pairSet;
  const pairDefs = pairSet.pairs;
  const [pairsOnly, setPairsOnly] = useState(false);
  const [pairProgress, setPairProgress] = useState<[number, number] | null>(null);
  const [groupProgress, setGroupProgress] = useState<[number, number]>([0, 0]);
  // Group rows by one of the six classification levels (main-table views).
  const [groupBy, setGroupBy] = useState<string>("none");
  const [collapsedGroups, setCollapsedGroups] = useState<Set<string>>(new Set());
  const toggleGroup = (label: string) =>
    setCollapsedGroups((prev) => {
      const next = new Set(prev);
      if (next.has(label)) next.delete(label);
      else next.add(label);
      return next;
    });
  const { baskets } = useBaskets();
  // Basket rows carry the basket NAME; Charts wants `BASKET:<id>`.
  const basketIdByName = useMemo(() => new Map(baskets.map((b) => [b.name, b.id] as [string, string])), [baskets]);
  // Monthly view statistic: avg return / win rate (% of years positive) /
  // return relative to the subindustry peer mean (seasonal alpha) / hit rate
  // of touching +X% at ANY point intra-month (not just where the month ends).
  const [monthlyStat, setMonthlyStat] = useState<"avg" | "med" | "win" | "rel" | "relMed" | "hit">("avg");
  // Quarterly view statistic: mean or median quarter return across years.
  const [quarterStat, setQuarterStat] = useState<keyof typeof QUARTER_STAT_SUFFIX>("avg");
  const [touchPct, setTouchPct] = useState("3");
  // Periods view statistic: period-end return / highest / lowest point
  // touched within the period vs its start ("did it hit X% intra-period?").
  const [periodStat, setPeriodStat] = useState<"end" | "max" | "min">("end");
  // Metric runs (docs/metric-expansion-plan.md M1 + M2): "close" = price (default); changeMode
  // undefined = the metric's default (% for multiples, bp level for yields …). One shared state
  // for every view: Periods, Quarterly, Monthly, Event Returns, Seasonal Patterns / Rank and Regimes.
  const [metric, setMetric] = useState("close");
  const [changeMode, setChangeMode] = useState<ChangeMode | undefined>(undefined);
  // Daily / Weekly / Monthly bars for every view (shared/barMode): weekly / monthly run each
  // view on period-end closes. Rides the MetricView (mv.bar + mv.params.bar).
  const [barMode, setBarMode] = useState<BarMode>("daily");
  // Monthly bars: windows start on the 1st (month grid) and run whole months (31-day steps, so
  // each end resolves to the right month-end close). A semimonth grid snapped to month-end
  // closes and mislabelled every mid-month window (frequency plan F3).
  const seasonalScan = useMemo<SeasonalScanOpts>(() => {
    if (barMode !== "monthly") return seasonalScanRaw;
    const m0 = Math.max(1, Math.round(seasonalScanRaw.minDays / 30.4));
    const m1 = Math.max(m0, Math.round(seasonalScanRaw.maxDays / 30.4));
    return { ...seasonalScanRaw, grid: "month", minDays: 31 * m0, maxDays: 31 * m1, steps: Math.min(12, m1 - m0 + 1) };
  }, [seasonalScanRaw, barMode]);
  const seasonalScanKey = JSON.stringify(seasonalScan);
  const metricMv = useMemo(() => withBar(metricView(metric, changeMode), barMode), [metric, changeMode, barMode]);
  // Opened from a Seasonality alert: run on the alert's metric (config.metric, else the spec's;
  // absent = price) and hand the Upcoming panel its settings (it applies them once mounted).
  const [upcomingAlertCfg, setUpcomingAlertCfg] = useState<unknown>(null);
  const metricUnitRef = useRef(metricMv.unit);
  metricUnitRef.current = metricMv.unit;
  const applyAlertMetric = (cfg: unknown, specMetric?: unknown) => {
    const am = alertMetricOf(cfg, specMetric);
    const nu = metricView(am.metric, am.changeMode).unit;
    if (nu !== metricUnitRef.current) setTouchPct(TOUCH_DEFAULT[nu]); // same rule as the Run-on control
    setMetric(am.metric);
    setChangeMode(am.changeMode);
    // The alert ran on these bars (config.barMode; absent = daily, alerts made before 2026-11-20).
    setBarMode(parseBarMode((cfg as { barMode?: unknown } | null)?.barMode));
  };
  useAlertApplyWithSpec(SEASONAL_ALERT_KEY, (cfg, specMetric) => {
    applyAlertMetric(cfg, specMetric);
    setUpcomingAlertCfg(cfg ?? {});
  });
  // Regime-flip alerts (made after 2026-11-17 carry a presetKey + config): Regimes view, its
  // settings and the outcome metric (absent = price).
  useAlertApplyWithSpec(REGIME_ALERT_KEY, (cfg, specMetric) => {
    applyAlertMetric(cfg, specMetric);
    if (cfg?.regimes && typeof cfg.regimes === "object") setRegimeCfg(hydrateRegimeCfg(cfg.regimes));
    setViewMode("regimes");
  });
  const clearUpcomingAlertCfg = useCallback(() => setUpcomingAlertCfg(null), []);
  const seasonalViewOn = viewMode === "seasonal-patterns" || viewMode === "seasonal-rank";
  /** What every view's data runs on (price = PRICE_VIEW, exactly the old requests). */
  const mv = metricMv;
  const mvKey = (mv.isPrice ? "" : `${mv.metric}|${mv.mode}`) + (barMode === "daily" ? "" : `@${barMode}`);
  /** Column-catalog context: nothing on price, so price headers are unchanged. */
  const pcx = useMemo<PerfColCtx | undefined>(() => (mv.isPrice ? undefined : swCtxOf(mv)), [mv]);
  /** The change rule for client-side pricing (scale in client-loaded units); undefined on price. */
  const mvChange = useMemo(() => (mv.isPrice ? undefined : { mode: mv.mode, scale: mv.spec.scale }), [mv]);
  /** Header unit suffix for the stat toggles: "%" / "bp" / "pp" / "chg". */
  const uSfx = mv.unit === "%" ? "%" : mv.unit || "chg";

  // ── Column filters ──
  // Main grid (periods / quarterly / monthly / events): columns follow the
  // active view and the DISPLAYED statistic (all values are already in % units).
  const mainFilterCols = useMemo<FilterColumn<any>[]>(() => {
    const cols: FilterColumn<any>[] = [
      { key: "ticker", type: "text", label: "Ticker", get: (r) => r.ticker },
      { key: "name", type: "text", label: "Name", get: (r) => r.name },
    ];
    // Labels come from lib/perfGridColumns (same text as the headers); keys unchanged.
    if (viewMode === "periods") {
      const suf = periodStat === "max" ? "Max" : periodStat === "min" ? "Min" : "";
      cols.push({ key: "lastClose", type: "num", label: lastCloseCol(pcx).header, get: (r) => r.lastClose });
      for (const c of PERIOD_COLUMNS) cols.push({ key: c, type: "num", label: periodCol(c, periodStat, pcx).header, get: (r) => r[`${c}${suf}`] });
      if (customStart && customEnd) cols.push({ key: "custom", type: "num", label: periodCol(null, periodStat, pcx).header, get: (r) => r[`custom${suf}`] });
    } else if (viewMode === "seasonality") {
      cols.push({ key: "lastClose", type: "num", label: lastCloseCol(pcx).header, get: (r) => r.lastClose });
      for (const c of QUARTER_COLUMNS) cols.push({ key: c, type: "num", label: quarterCol(c, quarterStat, pcx).header, get: (r) => r[`${c}${QUARTER_STAT_SUFFIX[quarterStat]}`] });
    } else if (viewMode === "monthly") {
      const suf = MONTHLY_STAT_SUFFIX[monthlyStat];
      const tp = Math.max(TOUCH_MIN[mv.unit], parseFloat(touchPct) || +TOUCH_DEFAULT[mv.unit]);
      for (const m of MONTHLY_LABELS as string[]) cols.push({ key: m, type: "num", label: monthCol(m, monthlyStat, tp, pcx).header, get: (r) => r[`${m}${suf}`] });
      cols.push({ key: "yearsOfData", type: "num", label: yearsCol(pcx).header, get: (r) => r.yearsOfData });
    } else if (viewMode === "events") {
      cols.push({ key: "eventCount", type: "num", label: EVENTS_COL.header, get: (r) => r.eventCount });
      const wins = eventHasPreWindows(eventType as EventType) ? [...EVENT_WINDOWS_PRE, ...EVENT_WINDOWS_POST] : [...EVENT_WINDOWS_POST];
      for (const w of wins) cols.push({ key: `w_${w}`, type: "num", label: eventCol(EVENT_WINDOW_LABELS[w], w, eventStat as "avg" | "median" | "winRate", pcx).header, get: (r) => r[eventStat]?.[w] });
    }
    return cols;
  }, [viewMode, periodStat, monthlyStat, quarterStat, eventStat, eventType, customStart, customEnd, touchPct, pcx, mv.unit]);
  const cfMain = useColumnFilters(mainFilterCols, { persistKey: "perf-main" });

  // Seasonal Patterns: ticker-level columns here; window stats filter per side
  // on EVERY pooled window (cfBull / cfBear, lib/seasonalWindows).
  const seasonalFilterCols = useMemo<FilterColumn<any>[]>(() => [
    { key: "ticker", type: "text", label: "Ticker", get: (r) => r.ticker },
    { key: "name", type: "text", label: "Name", get: (r) => r.name },
    { key: "yearsOfData", type: "num", label: swFilterLabel("yrs"), get: (r) => r.yearsOfData },
  ], []);
  const cfSeasonal = useColumnFilters(seasonalFilterCols, { persistKey: "perf-seasonal" });
  // Labels follow the run's unit like the headers ("Avg window (bp)"); price = SEASONAL_WINDOW_COLUMNS.
  const seasonalWinCols = useMemo(() => (pcx ? seasonalWindowColumns(pcx) : SEASONAL_WINDOW_COLUMNS), [pcx]);
  const cfBull = useColumnFilters(seasonalWinCols, { persistKey: "perf-seasonal-bull" });
  const cfBear = useColumnFilters(seasonalWinCols, { persistKey: "perf-seasonal-bear" });
  const cfBullSetAll = cfBull.setAll;
  const cfBearSetAll = cfBear.setAll;
  const cfMainSetAll = cfMain.setAll;
  const cfSeasonalSetAll = cfSeasonal.setAll;

  // ── Workspace state ──
  const serializeState = useCallback(
    () => ({
      viewMode,
      filters: serializeFilters(filters),
      manualTickers: [...manualTickers],
      customStart,
      customEnd,
      sortKey,
      sortAsc,
      eventType,
      eventStat,
      seasonalMinDays: seasonal.minDays,
      seasonalMaxDays: seasonal.maxDays,
      seasonal,
      showBaskets,
      pairDefs: pairSet.state,
      pairsOnly,
      groupBy,
      collapsedGroups: [...collapsedGroups],
      monthlyStat,
      quarterStat,
      periodStat,
      touchPct,
      colFilters: cfMain.filters,
      colFiltersSeasonal: cfSeasonal.filters,
      colFiltersSeasonalBull: cfBull.filters,
      colFiltersSeasonalBear: cfBear.filters,
      seasonalRank,
      regimes: regimeCfg,
      showPaths,
      // Absent = the default size (saves from before S2 look exactly as before).
      ...(pathSize !== DEFAULT_PATH_SIZE ? { pathSize } : {}),
      // Absent = price (so templates / workspaces saved on price look exactly as before).
      ...(metric !== "close" ? { metric, ...(changeMode ? { changeMode } : {}) } : {}),
      // Absent = daily (every save before the bar switch).
      ...(barMode !== "daily" ? { barMode } : {}),
    }),
    [viewMode, filters, manualTickers, customStart, customEnd, sortKey, sortAsc, eventType, eventStat, seasonal, showBaskets, pairSet.state, pairsOnly, monthlyStat, quarterStat, periodStat, touchPct, groupBy, collapsedGroups, cfMain.filters, cfSeasonal.filters, cfBull.filters, cfBear.filters, seasonalRank, regimeCfg, showPaths, pathSize, metric, changeMode, barMode]
  );

  const hydrateState = useCallback((state: any) => {
    if (state.viewMode !== undefined) setViewMode(state.viewMode);
    if (state.filters !== undefined) setFilters(deserializeFilters(state.filters));
    if (state.manualTickers !== undefined) setManualTickers(new Set(state.manualTickers));
    if (state.customStart !== undefined) setCustomStart(state.customStart);
    if (state.customEnd !== undefined) setCustomEnd(state.customEnd);
    if (state.sortKey !== undefined) setSortKey(state.sortKey);
    if (state.sortAsc !== undefined) setSortAsc(state.sortAsc);
    if (state.eventType !== undefined) setEventType(state.eventType);
    if (state.eventStat !== undefined) setEventStat(state.eventStat);
    if (state.seasonal && typeof state.seasonal === "object") {
      setSeasonal({ ...SEASONAL_SETTINGS_DEFAULTS, ...state.seasonal });
    } else if (state.seasonalMinDays !== undefined || state.seasonalMaxDays !== undefined) {
      // Saved before the Scan settings section: only the length range existed.
      setSeasonal((s) => ({ ...s, minDays: state.seasonalMinDays ?? s.minDays, maxDays: state.seasonalMaxDays ?? s.maxDays }));
    }
    if (typeof state.showPaths === "boolean") setShowPaths(state.showPaths);
    setPathSize(parsePathSize(state.pathSize));
    // A missing metric means price (every save before M1); a missing mode = the metric's default.
    setMetric(normalizeMetricParam(state.metric));
    setChangeMode(parseChangeParam(state.changeMode));
    setBarMode(parseBarMode(state.barMode));
    if (state.seasonalRank && typeof state.seasonalRank === "object") setSeasonalRank({ ...SEASONAL_RANK_DEFAULTS, ...state.seasonalRank });
    if (state.regimes && typeof state.regimes === "object") setRegimeCfg(hydrateRegimeCfg(state.regimes));
    if (state.showBaskets !== undefined) setShowBaskets(state.showBaskets);
    if (state.pairDefs !== undefined) hydratePairSet(state.pairDefs);
    if (typeof state.pairsOnly === "boolean") setPairsOnly(state.pairsOnly);
    if (state.groupBy !== undefined) setGroupBy(state.groupBy);
    if (state.collapsedGroups !== undefined) setCollapsedGroups(new Set(state.collapsedGroups));
    if (state.monthlyStat !== undefined) setMonthlyStat(state.monthlyStat);
    if (state.periodStat !== undefined) setPeriodStat(state.periodStat);
    if (state.quarterStat in QUARTER_STAT_SUFFIX) setQuarterStat(state.quarterStat);
    if (state.touchPct !== undefined) setTouchPct(state.touchPct);
    if (state.colFilters !== undefined) cfMainSetAll(state.colFilters);
    if (state.colFiltersSeasonal !== undefined) {
      // Older saves kept window filters here as bull_<stat> / bear_<stat>
      // (top window only); move them to the per-side window filters.
      const tick: ColumnFilterState = {}, bull: ColumnFilterState = {}, bear: ColumnFilterState = {};
      for (const [k, v] of Object.entries((state.colFiltersSeasonal ?? {}) as ColumnFilterState)) {
        if (k.startsWith("bull_")) bull[k.slice(5)] = v;
        else if (k.startsWith("bear_")) bear[k.slice(5)] = v;
        else tick[k] = v;
      }
      cfSeasonalSetAll(tick);
      if (state.colFiltersSeasonalBull === undefined && Object.keys(bull).length) cfBullSetAll(bull);
      if (state.colFiltersSeasonalBear === undefined && Object.keys(bear).length) cfBearSetAll(bear);
    }
    if (state.colFiltersSeasonalBull !== undefined) cfBullSetAll(state.colFiltersSeasonalBull);
    if (state.colFiltersSeasonalBear !== undefined) cfBearSetAll(state.colFiltersSeasonalBear);
  }, [cfMainSetAll, cfSeasonalSetAll, cfBullSetAll, cfBearSetAll, hydratePairSet]);

  useWorkspaceState("performance", serializeState, hydrateState);

  // ── Data queries ──
  const { data: perfData, isLoading: perfLoading } = useQuery({
    queryKey: ["/perf-data", customStart, customEnd],
    queryFn: () => fetchPerfData(customStart || undefined, customEnd || undefined),
  });
  // In the view's change unit (bp / pp / own units on a level metric); price = the old 0.5% floor, 3% default.
  const touchNum = Math.max(TOUCH_MIN[mv.unit], parseFloat(touchPct) || +TOUCH_DEFAULT[mv.unit]);
  // Group scope: workbook names come from the rows above, the rest from Yahoo.
  const groupWorkbook = useMemo(
    () => (perfData ?? []).filter((r: any) => !universeTickers || universeTickers.has(r.ticker)),
    [perfData, universeTickers],
  );
  const group = useGroupScope(groupWorkbook, "perf");
  const { hydrate: hydrateGroup } = group;
  const groupView: PerfGroupView | null =
    viewMode === "periods" || viewMode === "seasonality" || viewMode === "seasonal-rank" || viewMode === "regimes" ? "periods" : viewMode === "monthly" ? "monthly" : viewMode === "seasonal-patterns" ? "seasonal" : null;
  const groupPriceOnly = useMemo(() => {
    // Exact saved list: every pinned name the workbook rows lack loads from Yahoo
    // (global-group listings resolved from the group's whole pool).
    if (universePin.set) {
      if (!perfData) return [];
      const wb = new Set(perfData.map((r: any) => String(r.ticker).toUpperCase()));
      const seen = new Set<string>();
      const out: any[] = [];
      if (group.source === "global") {
        for (const m of group.pool) {
          if (m.inWorkbook) continue;
          const sym = basketSymbolOf(m)?.toUpperCase();
          if (!sym || !universePin.set.has(sym) || wb.has(sym) || seen.has(sym)) continue;
          seen.add(sym);
          out.push(m);
        }
      }
      for (const t of universePin.set) if (!wb.has(t) && !seen.has(t)) out.push({ ticker: t, name: t });
      return out;
    }
    return group.source === "global"
      ? group.members.filter((m) => !m.inWorkbook)
      : basketOutsiders(basketScope.members, perfData ?? []).map((t) => ({ ticker: t, name: t }));
  }, [group.source, group.members, group.pool, basketScope.members, perfData, universePin.set]);
  const groupAbort = useRef<AbortController | null>(null);
  // Seasonal Rank / Regimes read these rows for scope only: they stay on price there.
  const groupOnMetric = groupView !== null && viewMode !== "seasonal-rank" && viewMode !== "regimes";
  const { data: groupRows, isFetching: groupFetching } = useQuery({
    queryKey: ["/perf-group", groupView, groupPriceOnly.map((m) => m.ticker).join(","), customStart, customEnd, touchNum, seasonalScanKey, groupOnMetric ? mvKey : ""],
    enabled: !!groupView && groupPriceOnly.length > 0,
    staleTime: 10 * 60 * 1000,
    gcTime: 60 * 1000,
    queryFn: () => {
      setGroupProgress([0, groupPriceOnly.length]);
      groupAbort.current = new AbortController();
      return loadPerfGroupRows(
        groupView!,
        groupPriceOnly,
        // Rows follow the page's metric (names outside the workbook have price only → noMetric).
        { start: customStart || undefined, end: customEnd || undefined, touch: touchNum, ...seasonalScan, ...(groupOnMetric ? mv.params : {}) },
        (d, t) => setGroupProgress([d, t]),
        groupAbort.current.signal,
      );
    },
  });

  // Density guard (docs/metric-expansion-plan.md §1.5, decision §5.1 = block): runs on the
  // CLIENT from a sample of the scope's own series of the metric — up to 5 workbook names that
  // have it (getMetricSeries, cached) — each classified by shared/metricDensity on the dates its
  // value changes; the majority verdict wins (ties → the stricter). Price never gates.
  // Per view (M2): Seasonal views gate "seasonal" (quarterly blocked); Monthly gates
  // "monthly-view" (anything but quarterly); Periods / Quarterly / Events / Regimes only WARN
  // (a sparse series still has a period-end change, the warning says how sparse it is).
  const gateSample = useMemo(() => groupWorkbook.slice(0, 12).map((r: any) => String(r.ticker)), [groupWorkbook]);
  const { data: densityInfos, isFetching: gateBusy } = useQuery<DensityInfo[]>({
    queryKey: ["/perf-metric-density-info", metricMv.metric, gateSample.join(",")],
    enabled: !metricMv.isPrice && gateSample.length > 0,
    staleTime: 30 * 60_000,
    queryFn: async () => {
      const out: DensityInfo[] = [];
      for (const t of gateSample) {
        if (out.length >= 5) break;
        const pts = await getMetricSeries(t, metricMv.metric, { slim: true }).catch(() => []);
        if (pts.length >= 30) out.push(classifyDensity(pts));
      }
      return out;
    },
  });
  const metricGate: GateResult | null = useMemo(() => {
    if (metricMv.isPrice || !densityInfos?.length) return null;
    if (seasonalViewOn) return majorityGate(densityInfos.map((d) => densityGate("seasonal", d)));
    if (viewMode === "monthly") return majorityGate(densityInfos.map((d) => densityGate("monthly-view", d)));
    const g = majorityGate(densityInfos.map((d) => densityGate("seasonal", d)));
    // Warn, never block, outside the calendar studies.
    return g && g.verdict === "block" ? { ...g, verdict: "warn", reason: `${g.reason.replace(/ so (a calendar or σ study would mostly reflect the reporting calendar|it can only be studied in monthly views)\./, ".")} Short periods will often show no change.` } : g;
  }, [metricMv.isPrice, densityInfos, seasonalViewOn, viewMode]);
  const metricBlocked = metricGate?.verdict === "block";
  /** Waiting for the density verdict before running a view that can be blocked. */
  const gatePending = !mv.isPrice && gateBusy && (seasonalViewOn || viewMode === "monthly");

  const { data: monthlyData, isLoading: monthlyLoading } = useQuery<any[]>({
    // Only a rescan of the SAME metric keeps old rows (never price rows under a metric's labels).
    queryKey: ["/monthly-seasonality", touchNum, mvKey],
    queryFn: () => fetchMonthlySeasonality(touchNum, mv.params),
    enabled: viewMode === "monthly" && !metricBlocked && !gatePending,
  });
  const { data: eventData, isLoading: eventLoading } = useQuery({
    queryKey: ["/event-returns-local", eventType, mvKey, mvChange?.scale ?? 1],
    queryFn: () => getEventReturns(eventType as EventType, mvChange ? { metric: mv.metric, change: mvChange } : null, barMode),
    enabled: viewMode === "events",
  });
  // Periods / Quarterly on a metric (the price feed above keeps serving scope, classification
  // and the Seasonal Rank / Regimes rows).
  const { data: perfMetricData, isLoading: perfMetricLoading } = useQuery({
    queryKey: ["/perf-data-metric", customStart, customEnd, mvKey],
    queryFn: () => fetchPerfData(customStart || undefined, customEnd || undefined, mv.params),
    enabled: (!mv.isPrice || isCoarse(mv)) && (viewMode === "periods" || viewMode === "seasonality"),
  });

  // Keeps the last scan on screen while a new one runs, so changing a setting
  // doesn't blank the page (and the settings panel) behind the loader.
  const { data: seasonalData, isLoading: seasonalLoading, isFetching: seasonalFetching } = useQuery({
    // Only a rescan of the SAME metric keeps the old rows (never show price rows under a metric's labels).
    placeholderData: (prev: any[] | undefined, prevQuery: any) => (prevQuery?.queryKey?.[2] === mvKey ? prev : undefined),
    queryKey: ["/seasonal-patterns", seasonalScanKey, mvKey],
    queryFn: () => fetchSeasonalPatterns(seasonalScan.minYears, seasonalScan.minDays, seasonalScan.maxDays, {
      steps: seasonalScan.steps, grid: seasonalScan.grid, top: seasonalScan.top, distinct: seasonalScan.distinct, ...mv.params,
    }),
    // The Seasonal Rank view reads the scan too (its Live / Next columns). A blocked metric never scans.
    enabled: seasonalViewOn && !metricBlocked && (mv.isPrice || !gateBusy),
  });

  // Basket composite rows (periods/seasonality + monthly views)
  const basketsKey = useMemo(
    () => baskets.map((b) => `${b.id}:${b.tickers.join(",")}`).join("|"),
    [baskets]
  );
  // A metric run prices each basket's weighted-average metric (lib/basketMetricSeries: the same
  // series Charts plots for BASKET:<id>, weights as of each date); price = the basket index.
  const { data: basketRowData, isFetching: basketsComputing } = useQuery({
    queryKey: ["/perf-basket-rows", basketsKey, customStart, customEnd, seasonalScanKey, touchNum, mvKey],
    enabled: showBaskets && baskets.length > 0,
    queryFn: async ({ signal }) => {
      const barsByName: Record<string, BasketBar[]> = {}; // in-window path chart
      // Bars at concurrency 6 — the serial loop took ~90s over 40+ auto-baskets, which
      // read as "the button does nothing". Row order doesn't matter (merged
      // rows are re-sorted with the rest of the table).
      const list = baskets.filter((b) => b.tickers?.length);
      const items: Array<{ subject: Basket; bars: BasketBar[] }> = [];
      let next = 0;
      async function worker() {
        for (;;) {
          const idx = next++;
          if (idx >= list.length) return;
          const b = list[idx];
          try {
            let bars: BasketBar[];
            if (mv.isPrice) {
              const ohlc = await getBasketOhlc(b);
              if (!ohlc || !ohlc.closes.length) continue;
              bars = ohlc.priceDates.map((d: string, i: number) => ({ date: d, close: ohlc.closes[i] }));
            } else {
              const pts = await basketWeightedMetricSeries(b, mv.metric).catch(() => []);
              bars = pts.filter((p) => Number.isFinite(p.value) && (mv.mode === "level" || p.value > 0)).map((p) => ({ date: p.time.slice(0, 10), close: p.value }));
              if (bars.length < 30) continue;
            }
            // barsByName keeps the DAILY bars (sparklines, Seasonal Rank, Regimes and the path
            // loader resample them themselves); the rows are priced on the page's bars.
            items.push({ subject: b, bars });
            barsByName[b.name] = bars;
          } catch { /* skip basket */ }
        }
      }
      await Promise.all(Array.from({ length: 6 }, () => worker()));
      // Rows off the main thread (lib/perfCompositeRows in workers/perfComposite.worker.ts).
      const rows = await runBasketRows(items, {
        customStart: customStart || undefined, customEnd: customEnd || undefined, scan: seasonalScan, touchNum, bar: barMode,
        view: { mode: mv.mode, spec: { scale: mv.spec.scale }, ...(mv.bar ? { bar: mv.bar } : {}) },
      }, signal);
      return { perf: rows.perf, monthly: rows.monthly, seasonal: rows.seasonal, barsByName };
    },
  });

  // Pair ratio rows — same row builders as baskets, fed the A/B close ratio.
  // Legs resolve from the workbook, falling back to the Yahoo/FMP proxy for
  // external symbols. Each leg is fetched once for the whole set (lib/pairLegSeries).
  // A 72-leg set is 2,556 pairs: the ratio bars are NOT built up front any more
  // (docs/eventlab-path-sparklines-plan.md S1.6) — rows build in a worker from the legs, and
  // `pairBars` below builds a pair's bars only when something reads them.
  const loadPairLegs = useCallback(async (defs: string[], legs: readonly string[]) => {
    const legSet = new Set(legs);
    const series = new Map<string, LegPoint[]>();
    await mapPool(legsOf(defs, legSet), 6, async (sym) => { series.set(sym, await loadLegCloses(sym)); });
    return { series, defs: defs.map((def) => ({ def, legs: splitPairKey(def, legSet) as [string, string] | null })) };
  }, []);
  // Leg closes load once per pair set; the rows below rebuild from them (a bar / scan / date
  // change doesn't refetch every leg).
  const pairBarsQ = useQuery({
    queryKey: ["/perf-pair-legs", pairDefs.join("|")],
    enabled: pairDefs.length > 0,
    staleTime: 10 * 60 * 1000,
    queryFn: () => loadPairLegs(pairDefs, pairSet.legs),
  });
  // Lazy Record view for the consumers that read bars by name (sparklines, path panels, Regimes,
  // Seasonal Rank). Built here, never inside query data (see lib/lazyBars).
  const pairBars = useMemo<BarsRecord | undefined>(() => {
    const data = pairBarsQ.data;
    if (!data) return undefined;
    const defIdx = new Map(data.defs.map((d) => [d.def, d] as const));
    return lazyBarsRecord(data.defs.map((d) => d.def), (def) => ratioOfLegs(data.series, defIdx.get(def)?.legs ?? null));
  }, [pairBarsQ.data]);
  const { data: pairRowData, isFetching: pairRowsComputing } = useQuery({
    queryKey: ["/perf-pair-rows", pairDefs.join("|"), customStart, customEnd, seasonalScanKey, touchNum, barMode],
    enabled: pairDefs.length > 0 && !!pairBarsQ.data,
    // Same bars only: never show daily rows under a weekly / monthly switch.
    placeholderData: (prev: any, prevQuery: any) => (prevQuery?.queryKey?.[6] === barMode ? prev : undefined),
    queryFn: async ({ signal }) => {
      const data = pairBarsQ.data!;
      setPairProgress([0, data.defs.length]);
      try {
        // Pairs run on price; weekly / monthly bars resample the ratio. Off the main thread.
        return await runPairRows(data.series, data.defs, {
          customStart: customStart || undefined, customEnd: customEnd || undefined, scan: seasonalScan, touchNum, bar: barMode,
        }, (done, total) => setPairProgress([done, total]), signal);
      } finally {
        setPairProgress(null);
      }
    },
  });
  const pairsComputing = pairBarsQ.isFetching || pairRowsComputing;
  /** Seasonal Patterns rows still (re)building — the server scan, basket rows or pair rows. */
  const seasonalRowsUpdating = seasonalFetching || basketsComputing || pairsComputing;
  // Events view: macro calendars are shared, company events are leg A's.
  const { data: pairEventRows } = useQuery({
    queryKey: ["/perf-pair-events", pairDefs.join("|"), eventType, barMode],
    enabled: pairDefs.length > 0 && viewMode === "events" && !!pairBarsQ.data,
    queryFn: async ({ signal }) => {
      const data = pairBarsQ.data!;
      // Chunks of 100 pairs, each pair's bars built just for its chunk: a 2,556-pair set no
      // longer holds every ratio series at once or blocks the page in one task.
      const out: Awaited<ReturnType<typeof getPairEventReturns>> = [];
      for (let i = 0; i < data.defs.length; i += 100) {
        if (signal?.aborted) throw new DOMException("cancelled", "AbortError");
        const usable = data.defs.slice(i, i + 100)
          .map((d) => ({ key: d.def, legA: d.legs?.[0] ?? "", bars: ratioOfLegs(data.series, d.legs) }))
          .filter((p) => p.legA && p.bars.length >= 30);
        if (usable.length) out.push(...(await getPairEventReturns(eventType as EventType, usable, barMode)));
        await yieldMain();
      }
      return out.map((r) => Object.assign(r, { isPair: true }));
    },
  });

  // Weekly / monthly bars also read the param'd feed (the price feed stays daily for scope).
  const periodsOnMetric = (!mv.isPrice || isCoarse(mv)) && (viewMode === "periods" || viewMode === "seasonality");
  const isLoading =
    periodsOnMetric
      ? perfMetricLoading || perfLoading
      : viewMode === "periods" || viewMode === "seasonality" || viewMode === "seasonal-rank" || viewMode === "regimes"
      ? perfLoading
      : viewMode === "monthly"
      ? monthlyLoading || gatePending
      : viewMode === "seasonal-patterns"
      ? seasonalLoading || (!mv.isPrice && gateBusy)
      : eventLoading;

  // ── Filtered & sorted rows ──
  // Base (pre-filter) pool for the current view — feeds Country/Exchange options.
  const geoBasePool = useMemo<any[]>(() => {
    if (periodsOnMetric) return perfMetricData || [];
    if (viewMode === "periods" || viewMode === "seasonality" || viewMode === "seasonal-rank" || viewMode === "regimes") return perfData || [];
    if (viewMode === "monthly") return metricBlocked ? [] : monthlyData || [];
    if (viewMode === "seasonal-patterns") return seasonalData || [];
    return eventData || [];
  }, [perfData, perfMetricData, periodsOnMetric, monthlyData, seasonalData, eventData, viewMode, metricBlocked]);
  const geo = useGeoFilter(geoBasePool, "perf-geo");

  // ── Named-workspace save/restore: the session snapshot (serializeState) plus
  // search text, geo and basket scope. ──
  const serializePerfWs = useCallback(() => ({
    ...serializeState(),
    searchText,
    geoNations: [...geo.state.nations],
    geoExchanges: [...geo.state.exchanges],
    basketId: basketScope.basketId,
    groupScope: group.serialize(),
    universePin: universePin.serialize(),
  }), [serializeState, searchText, geo.state.nations, geo.state.exchanges, basketScope.basketId, group.serialize, universePin.serialize]);
  const { setNations: setPerfGeoNations, setExchanges: setPerfGeoExchanges } = geo;
  const { setBasketId: setPerfBasketId } = basketScope;
  const restorePerfWs = useCallback((s: any) => {
    if (!s) return;
    const { viewMode: vm, monthlyStat: ms, periodStat: ps, ...rest } = s;
    hydrateState(rest);
    if (!openedFromAlertRef.current && ["periods", "seasonality", "monthly", "events", "seasonal-patterns", "seasonal-rank", "regimes"].includes(vm)) setViewMode(vm);
    if (ms in MONTHLY_STAT_SUFFIX) setMonthlyStat(ms);
    if (ps === "end" || ps === "max" || ps === "min") setPeriodStat(ps);
    if (typeof s.searchText === "string") setSearchText(s.searchText);
    if (Array.isArray(s.geoNations)) setPerfGeoNations(new Set(s.geoNations));
    if (Array.isArray(s.geoExchanges)) setPerfGeoExchanges(new Set(s.geoExchanges));
    if (typeof s.basketId === "string") setPerfBasketId(s.basketId);
    hydrateGroup(s.groupScope);
    if ("universePin" in s) universePin.hydrate(s.universePin);
  }, [hydrateState, setPerfGeoNations, setPerfGeoExchanges, setPerfBasketId, hydrateGroup, universePin.hydrate]);
  useWorkspaceTab("event-lab:perf", serializePerfWs, restorePerfWs);

  // Rows after page-level filters (universe / basket scope / classification /
  // geo / search) — the pool the column filters run on (baseRows below).
  // Ticker rows under the live definition (universe / basket / group / filters / search).
  const liveTickerRows = useMemo(() => {
    let rows: any[] = geoBasePool;

    // Global group: workbook members keep their server rows, the rest come from Yahoo.
    if (group.source === "global") {
      const inGroup = new Set(group.members.filter((m) => m.inWorkbook).map((m) => String(m.ticker)));
      const q = searchText.trim().toLowerCase();
      const all = [...rows.filter((r: any) => inGroup.has(r.ticker)), ...(groupView ? groupRows?.rows ?? [] : [])];
      return q ? all.filter((r: any) => r.ticker.toLowerCase().includes(q) || (r.name || "").toLowerCase().includes(q)) : all;
    }

    if (universeTickers) {
      rows = rows.filter((r: any) => universeTickers.has(r.ticker));
    }

    if (basketScope.members) {
      rows = rows.filter((r: any) => basketScope.inScope(r.ticker));
      // A basket's names outside the workbook still get price rows.
      if (groupView && groupRows) rows = [...rows, ...groupRows.rows];
    }

    return geo.filterByGeo(filterPerformanceData(rows, filters, searchText, manualTickers));
  }, [geoBasePool, filters, searchText, manualTickers, universeTickers, basketScope.members, geo.filterByGeo, group.source, group.members, groupView, groupRows]);
  // Exact saved list: the pinned names from every row the view has (workbook + Yahoo price rows).
  const tickerPoolRows = useMemo(
    () => (groupView && groupRows ? [...geoBasePool, ...groupRows.rows] : geoBasePool),
    [geoBasePool, groupView, groupRows],
  );
  const tickerRows = useMemo(
    () => (universePin.exact ? universePin.pick(tickerPoolRows, (r: any) => r.ticker) : liveTickerRows),
    [universePin.exact, universePin.pick, tickerPoolRows, liveTickerRows],
  );
  // While exact, the fetched price rows are the pinned names, so the live list's
  // price-only names come from the live definition instead (for the banner diff).
  const liveTickerList = useMemo(() => {
    const rows = liveTickerRows.map((r: any) => String(r.ticker));
    if (!universePin.exact) return rows;
    const wbOnly = liveTickerRows.filter((r: any) => !r.priceOnly).map((r: any) => String(r.ticker));
    const priceOnly = group.source === "global"
      ? group.members.filter((m) => !m.inWorkbook).map((m) => basketSymbolOf(m)).filter((t): t is string => !!t)
      : basketOutsiders(basketScope.members, perfData ?? []);
    return [...wbOnly, ...priceOnly];
  }, [liveTickerRows, universePin.exact, group.source, group.members, basketScope.members, perfData]);
  const poolTickerList = useMemo(() => tickerPoolRows.map((r: any) => String(r.ticker)), [tickerPoolRows]);

  const baseRows = useMemo(() => {
    // Global group: no composite / pair rows (unchanged behaviour).
    if (group.source === "global") return tickerRows;

    // Basket composite rows: bypass universe/classification/geo filters
    // (baskets aren't tickers), but respect the free-text search.
    let basketExtras: any[] = [];
    // Basket rows follow the metric (their weighted-average metric, M2); pair rows are price
    // only for now, so a metric run leaves them out (note shown in the metric strip).
    if (showBaskets && basketRowData) {
      if (viewMode === "periods" || viewMode === "seasonality") basketExtras = basketRowData.perf;
      else if (viewMode === "monthly") basketExtras = metricBlocked ? [] : basketRowData.monthly;
      else if (viewMode === "seasonal-patterns") basketExtras = basketRowData.seasonal ?? [];
    }
    if (pairDefs.length && pairRowData && mv.isPrice) {
      if (viewMode === "periods" || viewMode === "seasonality") basketExtras = [...basketExtras, ...pairRowData.perf];
      else if (viewMode === "monthly") basketExtras = [...basketExtras, ...pairRowData.monthly];
      else if (viewMode === "seasonal-patterns") basketExtras = [...basketExtras, ...(pairRowData.seasonal ?? [])];
    }
    if (pairDefs.length && viewMode === "events" && pairEventRows && mv.isPrice) basketExtras = [...basketExtras, ...pairEventRows];
    {
      const q = searchText.trim().toLowerCase();
      if (q) {
        basketExtras = basketExtras.filter(
          (r: any) => r.ticker.toLowerCase().includes(q) || (r.name || "").toLowerCase().includes(q)
        );
      }
    }

    if (pairsOnly && pairDefs.length) return basketExtras.filter((r: any) => r.isPair);
    return [...tickerRows, ...basketExtras];
  }, [tickerRows, viewMode, searchText, showBaskets, basketRowData, pairDefs, pairRowData, pairEventRows, pairsOnly, group.source, mv.isPrice, metricBlocked]);

  const activeCf = viewMode === "seasonal-patterns" ? cfSeasonal : cfMain;
  const displayRows = useMemo(() => {
    return activeCf.apply(baseRows).slice().sort(
      (a: any, b: any) => {
        let av: any, bv: any;
        if (viewMode === "events" && sortKey.startsWith("w_")) {
          const windowId = parseInt(sortKey.replace("w_", ""));
          av = a[eventStat]?.[windowId] ?? null;
          bv = b[eventStat]?.[windowId] ?? null;
        } else if (viewMode === "monthly" && monthlyStat !== "avg" && (MONTHLY_LABELS as string[]).includes(sortKey)) {
          // Month columns sort by the statistic currently displayed.
          const suffix = MONTHLY_STAT_SUFFIX[monthlyStat];
          av = a[sortKey + suffix] ?? null;
          bv = b[sortKey + suffix] ?? null;
        } else if (viewMode === "seasonality" && quarterStat !== "avg" && QUARTER_COLUMNS.includes(sortKey)) {
          // Quarter columns sort by the statistic currently displayed.
          av = a[`${sortKey}${QUARTER_STAT_SUFFIX[quarterStat]}`] ?? null;
          bv = b[`${sortKey}${QUARTER_STAT_SUFFIX[quarterStat]}`] ?? null;
        } else if (viewMode === "periods" && periodStat !== "end" && (PERIOD_COLUMNS.includes(sortKey) || sortKey === "custom")) {
          // Period columns sort by the displayed excursion statistic.
          const suffix = periodStat === "max" ? "Max" : "Min";
          av = a[sortKey + suffix] ?? null;
          bv = b[sortKey + suffix] ?? null;
        } else if (viewMode === "seasonal-patterns" && (sortKey.startsWith("bull_") || sortKey.startsWith("bear_"))) {
          // Seasonal sub-columns sort tickers by their TOP window's stat.
          const side = sortKey.startsWith("bull_") ? "bullish" : "bearish";
          const stat = sortKey.slice(5);
          const pick = (r: any) => {
            const w = r[side]?.[0];
            if (!w) return null;
            switch (stat) {
              case "avg": return w.avgReturn;
              case "med": return w.medianReturn ?? w.avgReturn;
              case "win": return w.winRate;
              case "n": return w.years;
              case "t": return w.tStat;
              case "days": return w.calendarDays ?? null;
              default: return w.startLabel ?? null;
            }
          };
          av = pick(a);
          bv = pick(b);
        } else {
          av = a[sortKey];
          bv = b[sortKey];
        }
        if (av === null && bv === null) return 0;
        if (av === null) return 1;
        if (bv === null) return -1;
        if (typeof av === "string") return sortAsc ? av.localeCompare(bv) : bv.localeCompare(av);
        return sortAsc ? av - bv : bv - av;
      }
    );
  }, [baseRows, activeCf.apply, viewMode, sortKey, sortAsc, eventStat, monthlyStat, quarterStat, periodStat]);

  // Seasonal Patterns: what every section, the Upcoming panel and the CSV show —
  // ticker-filtered rows, each side cut to its filtered / ranked / top-N windows.
  const seasonalView = useMemo<SeasonalView>(
    () => ({ showN: seasonal.showN, rankBy: seasonal.rankBy, minAbsT: seasonal.minAbsT, bullFilters: cfBull.filters, bearFilters: cfBear.filters }),
    [seasonal.showN, seasonal.rankBy, seasonal.minAbsT, cfBull.filters, cfBear.filters],
  );
  const seasonalVisible = useMemo(
    () => (viewMode === "seasonal-patterns" ? visibleSeasonalRows(displayRows as SeasonalPatternRow[], seasonalView) : []),
    [viewMode, displayRows, seasonalView],
  );
  // Group calls (docs/seasonal-group-calls-plan.md G1/G2): every scope name ÷ the equal-weight
  // rest of the scope, scanned like a pair — a bullish window = "beats everything else then".
  // Only feeds the Group calls panel (these rows never join the tables).
  const [sgcEx, setSgcEx] = useState<boolean>(() => { try { return localStorage.getItem("reit-viz:sgc-ex") !== "0"; } catch { return true; } });
  const setSgcExPersist = useCallback((on: boolean) => { setSgcEx(on); try { localStorage.setItem("reit-viz:sgc-ex", on ? "1" : "0"); } catch { /* blocked */ } }, []);
  const [exProgress, setExProgress] = useState<[number, number] | null>(null);
  const sgcScope = useMemo(() => tickerRows.filter((r: any) => !r.priceOnly && !r.isBasket && !r.isPair).map((r: any) => String(r.ticker)).slice(0, 200), [tickerRows]);
  // Scope closes + each name ÷ the equal-weight rest of scope, loaded ONCE for every view that
  // needs group calls (Seasonal Patterns vs-scope windows, Monthly, …). Query cache only.
  const needScopeBars = group.source !== "global" && sgcScope.length >= 6 && ((viewMode === "seasonal-patterns" && sgcEx) || viewMode === "monthly" || viewMode === "seasonal-rank" || viewMode === "periods" || viewMode === "seasonality" || viewMode === "events" || viewMode === "regimes");
  // The scope series are the page's METRIC on every view (docs/metric-expansion-plan.md §3.5,
  // M2): each name ÷ the rest (% change) or minus the rest's average level change (level mode),
  // so group calls answer "which groups cheapen / rise more than the rest then".
  const { data: scopeBars, isFetching: scopeBarsLoading } = useQuery({
    queryKey: ["/perf-scope-bars", sgcScope.join("|"), mvKey],
    enabled: needScopeBars && !metricBlocked,
    staleTime: 30 * 60_000,
    queryFn: async () => {
      const series = new Map<string, LegPoint[]>();
      setExProgress([0, sgcScope.length]);
      let loaded = 0;
      await mapPool(sgcScope, 6, async (sym) => { const s = await loadLegCloses(sym, mv.metric).catch(() => [] as LegPoint[]); if (s.length > 250) series.set(sym, s); setExProgress([++loaded, sgcScope.length]); });
      setExProgress(null);
      return { series, ex: mv.mode === "level" ? excessVsOthersLevelBars(series) : excessVsOthersBars(series) };
    },
  });
  // Monthly group calls (docs/perf-group-calls-plan.md P1).
  // On the page's bars: each name's excess index resampled to weekly / monthly closes (daily = as loaded).
  const exBarsObj = useMemo(() => (scopeBars ? Object.fromEntries([...scopeBars.ex].map(([t, b]) => [t, resampleBars(b as BasketBar[], barMode)])) as Record<string, BasketBar[]> : null), [scopeBars, barMode]);
  /** Group-call bar settings: windows / lookbacks in this view's bars, `bar` for the engines. */
  const gcBarMsg = barMode === "daily" ? {} : { bar: barMode };
  const gcBar = barMode === "daily" ? undefined : barMode;
  const [pgcMonthOffset, setPgcMonthOffset] = useState<0 | 1>(0);
  const pgcMonth = ((new Date().getMonth() + pgcMonthOffset) % 12) + 1;
  // Seasonal Rank group calls (P2): the view's own point-in-time seasonal score, on excess bars.
  // The change definition rides along (omitted on price, so the price run is unchanged).
  const srChangeOpt = useMemo<{ change?: { mode: ChangeMode; scale: number } }>(() => (mv.isPrice ? {} : { change: { mode: mv.mode, scale: mv.spec.scale } }), [mv]);
  const srOpts = useMemo(() => ({ horizonDays: srHorizon(seasonalRank.horizon).days, minYears: seasonalRank.minYears, lookback: seasonalRank.lookback, shrinkK: seasonalRank.shrinkK, ...srChangeOpt, ...(barMode !== "daily" ? { bar: barMode } : {}) }), [seasonalRank.horizon, seasonalRank.minYears, seasonalRank.lookback, seasonalRank.shrinkK, srChangeOpt, barMode]);
  // Seasonal Rank's live group scores: in the worker (they held the render for ~0.3–0.8 s on
  // switching to Seasonal Rank). The last result is kept per (bars, settings, day), so switching
  // back shows it at once.
  const [srGroupScores, setSrGroupScores] = useState<Map<string, number> | null>(null);
  const srScoresCacheRef = useRef<{ bars: unknown; opts: unknown; iso: string; scores: Map<string, number> } | null>(null);
  useEffect(() => {
    if (viewMode !== "seasonal-rank" || !exBarsObj) { setSrGroupScores(null); return; }
    const iso = new Date().toISOString().slice(0, 10);
    const hit = srScoresCacheRef.current;
    if (hit && hit.bars === exBarsObj && hit.opts === srOpts && hit.iso === iso) { setSrGroupScores(hit.scores); return; }
    setSrGroupScores(null);
    const ctrl = new AbortController();
    runSeasonalRankScores(exBarsObj, iso, srOpts, ctrl.signal)
      .then((scores) => { srScoresCacheRef.current = { bars: exBarsObj, opts: srOpts, iso, scores }; setSrGroupScores(scores); })
      .catch(() => { /* cancelled / failed: the panel shows nothing */ });
    return () => ctrl.abort();
  }, [viewMode, exBarsObj, srOpts]);
  // Periods / Quarterly group calls (P3): trailing excess return = relative momentum.
  const [pgcLookback, setPgcLookback] = useState<21 | 63 | 126 | 252>(63);
  /** The lookback in this view's bars (63 trading days = 13 weeks = 3 months). */
  const pgcL = barMode === "daily" ? pgcLookback : barsFor(pgcLookback, barMode);
  const momentumGroupScores = useMemo(() => ((viewMode === "periods" || viewMode === "seasonality") && exBarsObj ? momentumScores(exBarsObj, pgcL, undefined, mvChange) : null), [viewMode, exBarsObj, pgcL, mvChange]);
  // Event Returns group calls (P4): average excess reaction to the selected event type.
  const [pgcEventWin, setPgcEventWin] = useState<1 | 5 | 21>(5);
  /** The reaction window in bars: 0 when shorter than one bar (+1D on weekly, +1W on monthly) — no calls, like the table's blank cells. */
  const pgcW = horizonBars(pgcEventWin, barMode);
  const pgcMacro = isMacroEvent(eventType as EventType);
  const { data: allEventsData } = useQuery({ queryKey: ["pgc-events"], queryFn: getEvents, enabled: viewMode === "events" && pgcMacro, staleTime: 30 * 60_000 });
  // Company events (earnings / ex-div): the checked per-name lists the Charts markers draw.
  const { data: pgcCompanyDates } = useQuery({
    queryKey: ["pgc-company-events", eventType, sgcScope.join("|")],
    queryFn: () => companyEventDatesBy(sgcScope, eventType === "ex_div" ? "ex_dividend" : "earnings"),
    enabled: viewMode === "events" && !pgcMacro && sgcScope.length > 0,
    staleTime: 30 * 60_000,
  });
  const pgcEventsBy = useMemo(() => {
    if (!pgcMacro) return pgcCompanyDates ? { by: pgcCompanyDates, macro: false } : null;
    if (!allEventsData) return null;
    const conv = (d: string) => { const q = d.split("/"); return q.length === 3 ? `${q[2]}-${q[0].padStart(2, "0")}-${q[1].padStart(2, "0")}` : d; };
    const shared = ((allEventsData["__macro__"]?.[eventType as EventType] ?? []) as string[]).map(conv).sort();
    const by: Record<string, string[]> = {};
    for (const t of sgcScope) by[t] = shared;
    return { by, macro: true };
  }, [pgcMacro, pgcCompanyDates, allEventsData, eventType, sgcScope]);
  const eventGroupScores = useMemo(() => (viewMode === "events" && exBarsObj && pgcEventsBy ? eventScores(exBarsObj, pgcEventsBy.by, pgcW, undefined, undefined, mvChange, gcBar) : null), [viewMode, exBarsObj, pgcEventsBy, pgcW, mvChange, gcBar]);
  // Ranges per view (docs/perf-group-calls-plan.md: "Ranges"): the group's own past outcomes.
  const pgcRangeMonthly = useCallback((mem: string[]) => (exBarsObj ? monthlyGroupRange(exBarsObj, mem, pgcMonth, mvChange, gcBar) : null), [exBarsObj, pgcMonth, mvChange, gcBar]);
  const pgcRangeSR = useCallback((mem: string[]) => (exBarsObj ? seasonalRankGroupRange(exBarsObj, mem, new Date().toISOString().slice(0, 10), srOpts.horizonDays, srOpts.change, gcBar) : null), [exBarsObj, srOpts.horizonDays, srOpts.change, gcBar]);
  const pgcRangeMomentum = useCallback((mem: string[]) => (exBarsObj ? momentumGroupRange(exBarsObj, mem, pgcL, mvChange) : null), [exBarsObj, pgcL, mvChange]);
  const pgcRangeEvents = useCallback((mem: string[]) => (exBarsObj && pgcEventsBy ? eventGroupRange(exBarsObj, pgcEventsBy.by, mem, pgcW, pgcEventsBy.macro, mvChange, gcBar) : null), [exBarsObj, pgcEventsBy, pgcW, mvChange, gcBar]);
  const monthlyGroupScores = useMemo(() => (viewMode === "monthly" && exBarsObj ? monthlyScores(exBarsObj, pgcMonth, undefined, undefined, mvChange, gcBar) : null), [viewMode, exBarsObj, pgcMonth, mvChange, gcBar]);
  /** Group-call text per view: price keeps its old wording; a metric says what it measures. */
  const gcWhat = mv.isPrice ? "excess return" : `excess change in ${mv.metric}`;
  const gcFmt = useCallback((d: number) => (x: number) => (mv.isPrice ? `${x >= 0 ? "+" : ""}${x.toFixed(d)}%` : fmtChange(x, mv.unit, d)), [mv.isPrice, mv.unit]);
  const gcLoading = `Loading ${mv.isPrice ? "closes" : mv.metric}${exProgress ? ` ${exProgress[0]}/${exProgress[1]}` : ""}…`;
  /** Validate messages carry the change rule only on a metric (price messages are unchanged). */
  const gcChangeMsg = mvChange ? { change: mvChange } : {};
  const { data: exRowData, isFetching: exRowsFetching } = useQuery({
    queryKey: ["/perf-ex-rows", sgcScope.join("|"), seasonalScanKey, !!scopeBars, mvKey, barMode],
    enabled: viewMode === "seasonal-patterns" && sgcEx && !!scopeBars,
    queryFn: async ({ signal }) => {
      const series = scopeBars!.series;
      // The page's bars (weekly / monthly excess indices; daily = as loaded).
      const bars = new Map([...scopeBars!.ex].map(([t, b]) => [t, resampleBars(b as BasketBar[], barMode)] as const));
      // Each name ÷ the other members of its own sub-industry (same closes, no extra fetch):
      // who leads / lags inside each group. Groups need ≥ 3 names (≥ 2 peers).
      const subOf = new Map((await getTickers().catch(() => [])).map((t: any) => [t.ticker as string, t.subindustry as string | undefined]));
      const groups = new Map<string, string[]>();
      for (const t of series.keys()) { const g = subOf.get(t); if (g) groups.set(g, [...(groups.get(g) ?? []), t]); }
      const inMeta: Array<{ id: string; t: string; g: string }> = [];
      const items: Array<{ subject: { id: string; name: string; tickers: string[] }; bars: BasketBar[] }> = [];
      for (const [t, b] of scopeBars!.ex) items.push({ subject: { id: `EX:${t}`, name: `${t} ÷ scope`, tickers: [t] }, bars: b as BasketBar[] });
      for (const [g, members] of groups) {
        if (members.length < 3) continue;
        const inBars = (mv.mode === "level" ? excessVsOthersLevelBars : excessVsOthersBars)(new Map(members.map((m) => [m, series.get(m)!])), 2);
        for (const [t, b0] of inBars) {
          const id = `IN:${t}`;
          inMeta.push({ id, t, g });
          items.push({ subject: { id, name: `${t} ÷ ${g}`, tickers: [t] }, bars: b0 as BasketBar[] });
        }
      }
      // One seasonal scan per name — ~144 of them held the main thread for seconds on switching to
      // Seasonal Patterns. Now in workers/perfComposite.worker.ts (same kernel; resampled there).
      const byId = new Map((await runSeasonalRows(items, {
        scan: seasonalScan, bar: barMode, view: { mode: mv.mode, spec: { scale: mv.spec.scale }, ...(mv.bar ? { bar: mv.bar } : {}) },
      }, signal)).map((r) => [r.id, r.row] as const));
      const seasonal: any[] = [];
      for (const t of scopeBars!.ex.keys()) {
        const row: any = byId.get(`EX:${t}`);
        if (row) seasonal.push(Object.assign(row, { name: "vs rest of scope", isEx: true, exOf: t, isBasket: false }));
      }
      const inSeasonal: any[] = [];
      for (const { id, t, g } of inMeta) {
        const row: any = byId.get(id);
        if (row) inSeasonal.push(Object.assign(row, { name: "vs own sub-industry", isIn: true, inOf: t, inLevel: "subindustry", inGroup: g, isBasket: false }));
      }
      // Bars stay in the query cache (never persisted) for the panel's walk-forward check (G3).
      return { seasonal, inSeasonal, bars: Object.fromEntries(bars) as Record<string, BasketBar[]> };
    },
  });
  const exVisible = useMemo(
    () => (sgcEx && exRowData ? visibleSeasonalRows(exRowData.seasonal as SeasonalPatternRow[], seasonalView) : null),
    [sgcEx, exRowData, seasonalView],
  );
  const inVisible = useMemo(
    () => (sgcEx && exRowData?.inSeasonal ? visibleSeasonalRows(exRowData.inSeasonal as SeasonalPatternRow[], seasonalView) : null),
    [sgcEx, exRowData, seasonalView],
  );
  // Every name in the pair set (explicit pairs + leg combos): pair breadth is judged against these.
  const sgcPairLegs = useMemo(() => legsOf(pairDefs, new Set(pairSet.legs)), [pairDefs, pairSet.legs]);
  const pairsFromScope = useCallback((legs: string[]) => { pairSet.clearLegs(); pairSet.addLegs(legs); }, [pairSet.clearLegs, pairSet.addLegs]);
  const sgcOpts = useMemo(() => {
    const legSet = new Set(pairSet.legs);
    return {
      legsOf: (t: string) => splitPairKey(t, legSet) as [string, string] | null,
      // Auto baskets stand for one classification group: id "auto:<level>:<value>".
      basketGroupOf: (name: string) => {
        const id = basketIdByName.get(name);
        const m = id ? /^auto:([A-Za-z]+):([^:]+)$/.exec(id) : null;
        return m ? { level: m[1], value: m[2] } : null;
      },
    };
  }, [pairSet.legs, basketIdByName]);

  // Seasonal Rank › Windows: the same visible windows (scan settings, window
  // filters, min |t|, rank-by, Show N) for the scope's names — workbook rows from
  // the scan, price-only scope names scanned on their own.
  const { data: rankGroupSeasonal } = useQuery({
    queryKey: ["/perf-group-rank-seasonal", groupPriceOnly.map((m) => m.ticker).join(","), seasonalScanKey, mvKey],
    enabled: viewMode === "seasonal-rank" && groupPriceOnly.length > 0 && !metricBlocked,
    staleTime: 10 * 60 * 1000,
    queryFn: () => loadPerfGroupRows("seasonal", groupPriceOnly, { ...seasonalScan, ...mv.params }),
  });
  const rankWindowRows = useMemo<SeasonalPatternRow[]>(() => {
    if (viewMode !== "seasonal-rank") return [];
    const scope = new Set(baseRows.map((r: any) => String(r.ticker)));
    const fromScan = (seasonalData ?? []).filter((r: any) => scope.has(String(r.ticker)));
    const have = new Set(fromScan.map((r: any) => String(r.ticker)));
    const priceOnly = ((rankGroupSeasonal?.rows ?? []) as SeasonalPatternRow[]).filter((r) => !have.has(r.ticker));
    return visibleSeasonalRows([...fromScan, ...priceOnly] as SeasonalPatternRow[], seasonalView);
  }, [viewMode, baseRows, seasonalData, rankGroupSeasonal, seasonalView]);
  // Seasonal Rank › Pairs: the pair set's rows, cut to the same visible windows.
  // Pairs are price only for now: a metric run shows no pair rows (Seasonal Rank says so).
  const rankPairRows = useMemo<SeasonalPatternRow[]>(
    () => (viewMode === "seasonal-rank" && mv.isPrice && pairRowData?.seasonal ? visibleSeasonalRows(pairRowData.seasonal as SeasonalPatternRow[], seasonalView) : []),
    [viewMode, pairRowData, seasonalView, mv.isPrice],
  );
  // Composite bars (baskets + pairs) for the in-window path charts. A metric run: basket bars
  // are the basket's metric; pairs (price only for now) are left out.
  const seasonalBarsByName = useMemo(
    () => mergeBarsRecords(basketRowData?.barsByName, mv.isPrice ? pairBars : undefined),
    [basketRowData, pairBars, mv.isPrice],
  );
  // Regimes: basket composites (when shown) and the pair set's ratio bars (price runs only).
  const regimeComposites = useMemo<RegimeComposite[]>(() => {
    if (viewMode !== "regimes") return [];
    const out: RegimeComposite[] = [];
    if (showBaskets && !pairsOnly) for (const [k, bars] of Object.entries(basketRowData?.barsByName ?? {})) out.push({ key: k, isBasket: true, bars });
    if (mv.isPrice) for (const [k, bars] of Object.entries(pairBars ?? {})) if (bars.length >= 30) out.push({ key: k, isPair: true, bars });
    return out;
  }, [viewMode, showBaskets, pairsOnly, basketRowData, pairBars, mv.isPrice]);
  const regimeRows = useMemo(() => (viewMode === "regimes" && pairsOnly && pairDefs.length ? [] : baseRows), [viewMode, pairsOnly, pairDefs.length, baseRows]);
  const pathView: PerfPathView | null = viewMode === "periods" || viewMode === "seasonality" || viewMode === "monthly" || viewMode === "events" ? viewMode : null;
  const pathOpts = useMemo(() => ({ customStart: customStart || undefined, customEnd: customEnd || undefined, eventType: eventType as EventType, barsByName: seasonalBarsByName, ...(mv.isPrice ? {} : { metric: mv.metric, change: mvChange }), ...(barMode !== "daily" ? { bar: barMode } : {}) }), [customStart, customEnd, eventType, seasonalBarsByName, mv.isPrice, mv.metric, mvChange, barMode]);
  useEffect(() => { setPathOpen(null); setPathDlg(null); }, [viewMode, eventType, customStart, customEnd, mvKey]);
  const pathKeysOf = (): string[] => (viewMode === "periods" ? [...PERIOD_COLUMNS, ...(customStart && customEnd ? ["custom"] : [])] : viewMode === "seasonality" ? QUARTER_COLUMNS : viewMode === "monthly" ? MONTHLY_LABELS : ["events"]);
  /** A row's full path panel: inline under the row (value-cell click) or inside the pop-up
   *  (sparkline click / Expand). */
  const pathPanelFor = (row: any, k: string, variant: "inline" | "dialog") => (
      <PathPanel
        ticker={row.ticker}
        name={row.name}
        title={viewMode === "periods" ? (k === "custom" ? "Custom range" : `Last ${k}`) : viewMode === "events" ? `Around ${String(eventType).replace("_", "-")}` : k}
        subtitle={viewMode === "periods" ? `${barMode} path, highest / lowest close marked` : viewMode === "events" ? `−1M … +3M ${barMode === "daily" ? "trading days" : barMode === "weekly" ? "in weekly bars" : "in monthly bars"}, rebased at the event close` : barMode === "daily" ? "every year's path through it" : `every year's path through it (${barMode} bars)`}
        queryKey={["/perf-path", viewMode, row.ticker, k, customStart, customEnd, eventType, row.isBasket || row.isPair ? "c" : row.priceOnly ? "y" : "w", ...(mv.isPrice ? [] : [mvKey, mv.spec.scale]), barMode]}
        load={() => pathDetailFor(pathView!, row, k, pathOpts)}
        unit={mv.unit}
        metric={mv.isPrice ? undefined : mv.metric}
        keys={viewMode === "events" ? undefined : pathKeysOf()}
        activeKey={k}
        onKey={(nk) => (variant === "dialog" ? setPathDlg({ ticker: row.ticker, key: nk }) : setPathOpen({ ticker: row.ticker, key: nk }))}
        onClose={() => (variant === "dialog" ? setPathDlg(null) : setPathOpen(null))}
        variant={variant}
        onExpand={variant === "inline" ? () => { setPathOpen(null); setPathDlg({ ticker: row.ticker, key: k }); } : undefined}
        onOpenPeriod={viewMode === "seasonality" || viewMode === "monthly" ? (d) => {
          const comp = compositeChartSymbol(row, basketIdByName);
          const sym = row.isPair || row.ticker.includes("/") ? row.ticker : comp ? comp.sym : row.isBasket ? null : row.ticker;
          if (!sym) return;
          const unit = viewMode === "seasonality" ? "quarter" : "month";
          const which = unit === "quarter" ? parseInt(k.slice(1)) : (MONTHLY_LABELS as string[]).indexOf(k) + 1;
          const avg = Number(row[k]);
          openPeriodInCharts(sym, `${row.ticker} · ${k} every year`, "Event Lab · Performance", calendarBands(d.instances, unit, which, !(avg < 0)), rangeForYears(d.instances.length));
        } : undefined}
        tableNote={viewMode === "events" ? "Post-event points equal the table's +1D … +3M averages. A pre-event point is the move from the event back to that day; the table's −1D … −1M columns show the same move the other way round (past → event)." : viewMode === "periods" ? "The line ends on this period's table value; the Max / Min stats are the marked highest / lowest closes." : (viewMode === "seasonality" && (quarterStat === "rel" || quarterStat === "relMed")) || (viewMode === "monthly" && (monthlyStat === "rel" || monthlyStat === "relMed")) ? "The table shows a peer-relative number here; the path is the name's own return, not vs peers." : (viewMode === "seasonality" && quarterStat === "med") || (viewMode === "monthly" && monthlyStat === "med") ? "The table shows the median year here — compare Median at end and the dashed median line. The bold line is the average." : "The bold average ends exactly on this cell's table value."}
      />
  );
  /** The cell key a row's sparkline opens on: the 12M (or custom) period, this quarter / month, or the event path. */
  const defaultPathKey = (): string =>
    viewMode === "periods" ? (customStart && customEnd ? "custom" : "12M")
      : viewMode === "seasonality" ? `Q${Math.floor(new Date().getMonth() / 3) + 1}`
      : viewMode === "monthly" ? MONTHLY_LABELS[new Date().getMonth()]
      : "events";
  const openPath = (ticker: string, key: string) => setPathOpen((cur) => (cur && cur.ticker === ticker && cur.key === key ? null : { ticker, key }));
  const loadPathsFor = useCallback(
    (row: SeasonalPatternRow, w: SeasonalWindow) => loadSeasonalPaths(row as any, w, seasonalBarsByName, mv),
    [seasonalBarsByName, mv],
  );
  // Rows the metric scan flagged: names that have no such metric (never a silent price fallback).
  const noMetricNames = useMemo(() => {
    if (mv.isPrice || viewMode === "regimes") return [] as string[];
    const scope = new Set(liveTickerRows.map((r: any) => String(r.ticker)));
    // The view's own feed flags names without the metric (Seasonal: the scan; Periods / Quarterly:
    // the metric feed; Monthly / Events: theirs); group (Yahoo) rows answer in noMetric.
    const feed: any[] = seasonalViewOn ? seasonalData ?? [] : periodsOnMetric ? perfMetricData ?? [] : viewMode === "monthly" ? monthlyData ?? [] : viewMode === "events" ? eventData ?? [] : [];
    const fromFeed = feed.filter((r: any) => r.noMetric && scope.has(String(r.ticker))).map((r: any) => String(r.ticker));
    return [...new Set([...fromFeed, ...(groupOnMetric ? groupRows?.noMetric ?? [] : []), ...(viewMode === "seasonal-rank" ? rankGroupSeasonal?.noMetric ?? [] : [])])].sort();
  }, [mv.isPrice, viewMode, seasonalViewOn, periodsOnMetric, liveTickerRows, seasonalData, perfMetricData, monthlyData, eventData, groupRows, groupOnMetric, rankGroupSeasonal]);
  // Path sparklines follow the metric in % or level mode (shared/perfPaths takes a change rule).
  const showSeasonalPaths = showPaths;
  // Every pooled window per side (before window filters) — funnel facets / ranges.
  const seasonalPools = useMemo(() => {
    if (viewMode !== "seasonal-patterns") return { bull: [] as SeasonalWindow[], bear: [] as SeasonalWindow[] };
    const rows = displayRows as SeasonalPatternRow[];
    return { bull: rows.flatMap((r) => r.bullish ?? []), bear: rows.flatMap((r) => r.bearish ?? []) };
  }, [viewMode, displayRows]);

  // Classification lookup for rows whose feed omits those fields (monthly
  // rows carry only ticker + month stats) — join from the periods feed.
  const classByTicker = useMemo(() => {
    const m = new Map<string, any>();
    for (const r of perfData ?? []) m.set(r.ticker, r);
    return m;
  }, [perfData]);

  // The filtered names offered as legs ("Legs from scope").
  const scopeNames = useMemo(() => baseRows.filter((r: any) => !r.isPair && !r.isBasket).map((r: any) => r.ticker as string), [baseRows]);

  // Grouped render list for the main table (periods/quarterly/monthly/events).
  // Groups appear in order of their best row under the current sort; rows stay
  // sorted within groups; baskets group under "Baskets".
  const renderItems = useMemo(() => {
    const grpActive = groupBy !== "none" && viewMode !== "seasonal-patterns";
    if (!grpActive) return displayRows.map((row: any) => ({ type: "row" as const, row }));
    const map = new Map<string, any[]>();
    for (const row of displayRows) {
      const cls = (row as any)[groupBy] ?? classByTicker.get(row.ticker)?.[groupBy];
      const key = row.isBasket ? "Baskets" : row.isPair ? "Pairs" : (cls || "Other");
      if (!map.has(key)) map.set(key, []);
      map.get(key)!.push(row);
    }
    const items: any[] = [];
    for (const [label, rows] of map) {
      items.push({ type: "group", label, count: rows.length });
      if (!collapsedGroups.has(label)) for (const row of rows) items.push({ type: "row", row });
    }
    return items;
  }, [displayRows, groupBy, viewMode, collapsedGroups, classByTicker]);

  // Path sparklines (docs/eventlab-path-sparklines-plan.md S1): EVERY rendered row, in render
  // order (groups as drawn, collapsed groups left out). It used to be the first 400 rows in sort
  // order, so a grouped table with a big pair set left the names on screen shimmering forever.
  const sparkRows = useMemo(() => (pathView ? renderItems.filter((it: any) => it.type === "row").map((it: any) => it.row) : []), [pathView, renderItems]);
  const sparks = usePerfSparks(viewMode, sparkRows, pathOpts, showPaths && !!pathView);
  // The pop-up steps through the same rows, in the same order.
  const dlgIdx = pathDlg ? sparkRows.findIndex((r: any) => r.ticker === pathDlg.ticker) : -1;
  const stepPathDlg = useCallback((dir: -1 | 1) => setPathDlg((cur) => {
    if (!cur) return cur;
    const nx = sparkRows[sparkRows.findIndex((r: any) => r.ticker === cur.ticker) + dir];
    return nx ? { ticker: nx.ticker, key: cur.key } : cur;
  }), [sparkRows]);

  const handleSort = useCallback(
    (col: string) => {
      if (sortKey === col) setSortAsc(!sortAsc);
      else { setSortKey(col); setSortAsc(false); }
    },
    [sortKey, sortAsc]
  );

  // ── CSV export ──
  const handleExportCsv = useCallback(() => {
    if (!displayRows.length) return;
    let colKeys: string[];
    let colLabels: string[];

    if (viewMode === "periods") {
      colKeys = [
        "ticker", "name", "lastClose",
        ...PERIOD_COLUMNS,
        ...PERIOD_COLUMNS.map((c) => `${c}Max`),
        ...PERIOD_COLUMNS.map((c) => `${c}Min`),
        ...(customStart && customEnd ? ["custom", "customMax", "customMin"] : []),
      ];
      colLabels = colKeys.map((k) =>
        k === "lastClose" ? "Last Close" : k.startsWith("custom") ? `${k.replace("custom", "Custom ")}(${customStart} to ${customEnd})` : k
      );
    } else if (viewMode === "seasonality") {
      const qStats = Object.keys(QUARTER_STAT_SUFFIX) as (keyof typeof QUARTER_STAT_SUFFIX)[];
      colKeys = ["ticker", "name", "lastClose", ...qStats.flatMap((st) => QUARTER_COLUMNS.map((q) => `${q}${QUARTER_STAT_SUFFIX[st]}`))];
      colLabels = ["Ticker", "Name", "Last Close", ...qStats.flatMap((st) => QUARTER_COLUMNS.map((q) => `${q} ${QUARTER_STAT_LABEL[st]} %`))];
    } else if (viewMode === "monthly") {
      colKeys = [
        "ticker", "name",
        ...MONTHLY_LABELS.map((m: string) => m),
        ...MONTHLY_LABELS.map((m: string) => `${m}Med`),
        ...MONTHLY_LABELS.map((m: string) => `${m}Win`),
        ...MONTHLY_LABELS.map((m: string) => `${m}Rel`),
        ...MONTHLY_LABELS.map((m: string) => `${m}RelMed`),
        ...MONTHLY_LABELS.map((m: string) => `${m}Hit`),
        "yearsOfData",
      ];
      colLabels = [
        "ticker", "name",
        ...MONTHLY_LABELS.map((m: string) => `${m} Avg %`),
        ...MONTHLY_LABELS.map((m: string) => `${m} Median %`),
        ...MONTHLY_LABELS.map((m: string) => `${m} Win %`),
        ...MONTHLY_LABELS.map((m: string) => `${m} vs Subind %`),
        ...MONTHLY_LABELS.map((m: string) => `${m} Median vs Subind %`),
        ...MONTHLY_LABELS.map((m: string) => `${m} ${monthlyHitWording(mv, "").word} ≥${touchPct}% %yrs`),
        "yearsOfData",
      ];
    } else if (viewMode === "seasonal-patterns") {
      const lines = [
        ["Ticker", "Name", "Years", "Type", "Window Start", "Window End", "Days", "Avg Return %", "Median Return %", "Win Rate %", "N", "t-stat", "Live now", "Now %", "Now as of"].join(","),
      ];
      // The windows on screen (filters, rank and Show N applied).
      for (const r of seasonalVisible) {
        for (const [type, ws] of [["Bullish", r.bullish], ["Bearish", r.bearish]] as const) {
          for (const w of ws) {
            const c = w.current;
            lines.push([r.ticker, `"${r.name}"`, r.yearsOfData, type, w.startLabel, w.endLabel, w.calendarDays ?? "", w.avgReturn.toFixed(4), w.medianReturn?.toFixed(4) ?? "", w.winRate.toFixed(1), w.years, w.tStat.toFixed(2), c ? "yes" : "", c?.ret != null ? c.ret.toFixed(4) : "", c?.asOf ?? ""].join(","));
          }
        }
      }
      const blob = new Blob([lines.join("\n")], { type: "text/csv" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `seasonal_patterns${barMode === "daily" ? "" : `_${barMode}`}_${new Date().toISOString().slice(0, 10)}.csv`;
      a.click();
      URL.revokeObjectURL(url);
      return;
    } else {
      const windowCols = eventHasPreWindows(eventType as EventType) ? [...EVENT_WINDOWS_PRE, ...EVENT_WINDOWS_POST] : [...EVENT_WINDOWS_POST];
      colKeys = ["ticker", "name", "eventCount", ...windowCols.map((w) => `${EVENT_WINDOW_LABELS[w]} Avg`), ...windowCols.map((w) => `${EVENT_WINDOW_LABELS[w]} WinRate`)];
      colLabels = colKeys;
    }

    const lines = [colLabels.join(",")];
    for (const row of displayRows) {
      if (viewMode === "events") {
        const windowCols = eventHasPreWindows(eventType as EventType) ? [...EVENT_WINDOWS_PRE, ...EVENT_WINDOWS_POST] : [...EVENT_WINDOWS_POST];
        lines.push([
          row.ticker,
          `"${row.name}"`,
          row.eventCount,
          ...windowCols.map((w) => row.avg?.[w]?.toFixed(4) ?? ""),
          ...windowCols.map((w) => row.winRate?.[w]?.toFixed(1) ?? ""),
        ].join(","));
      } else {
        lines.push(colKeys.map((k) => {
          const v = row[k];
          return v == null ? "" : typeof v === "number" ? v.toFixed(4) : `"${String(v).replace(/"/g, '""')}"`;
        }).join(","));
      }
    }
    const blob = new Blob([lines.join("\n")], { type: "text/csv" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `performance_${viewMode}${barMode === "daily" ? "" : `_${barMode}`}_${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }, [displayRows, seasonalVisible, viewMode, customStart, customEnd, eventType, touchPct]);

  // ── Sort icon component ──
  const SortIcon = ({ col }: { col: string }) =>
    sortKey !== col ? (
      <ArrowUpDown className="w-3 h-3 opacity-40" />
    ) : sortAsc ? (
      <SortAsc className="w-3 h-3" />
    ) : (
      <SortDesc className="w-3 h-3" />
    );

  // Call-style ({colHeader(...)}), not <ColHeader/>: a component declared in
  // the render body remounts every render and would close the filter popover.
  // The funnel binds to the active view's column-filter set.
  // `col` is the persisted sort/filter key (== the period label for 1W / Jan / Q1:
  // never change it); `label` + `hint` are display only (lib/perfGridColumns).
  const colHeader = (col: string, label: string, className?: string, hint?: Hint) => (
    <th
      key={col}
      data-col={col}
      className={`px-2 py-1.5 text-xs font-medium text-muted-foreground cursor-pointer hover:text-foreground select-none ${hint ? "align-bottom" : "whitespace-nowrap"} ${className || ""}`}
      onClick={() => handleSort(col)}
    >
      <div className="flex items-center gap-1">
        {hint ? <Hinted id={`perf-col-${col}`} hint={hint} span><span className="whitespace-normal leading-tight max-w-[7rem]">{label}</span></Hinted> : label}
        <SortIcon col={col} />
        <ColumnFilterButton cf={activeCf} columnKey={col} rows={baseRows} />
      </div>
    </th>
  );

  const VIEW_TABS = [
    { key: "periods", label: "Periods" },
    { key: "seasonality", label: "Quarterly" },
    { key: "monthly", label: "Monthly" },
    { key: "events", label: "Event Returns" },
    { key: "seasonal-patterns", label: "Seasonal Patterns" },
    { key: "seasonal-rank", label: "Seasonal Rank" },
    { key: "regimes", label: "Regimes" },
  ];

  // Metric run summary (every view): what is measured, the density warning, which rows are
  // left out (pair rows are price only for now; names without the metric).
  const compositesHidden = pairDefs.length > 0;
  const VIEW_TITLE: Record<string, string> = { periods: "Periods", seasonality: "Quarterly", monthly: "Monthly", events: "Event returns", "seasonal-patterns": "Seasonal windows", "seasonal-rank": "Seasonal rank", regimes: "Regimes (outcome)" };
  const metricStrip = (
    <div className="px-3 py-1 border-b border-border bg-card/40 flex flex-col gap-0.5 text-[11px]" data-testid="perf-metric-strip">
      <Hinted id="perf-metric-summary" span>
        <span data-testid="perf-metric-summary">
          <b className="text-foreground">{VIEW_TITLE[viewMode] ?? "Performance"} — {mv.label}</b>
          <span className="text-muted-foreground"> · up = <span className={mv.upGreen ? "text-emerald-400" : "text-red-400"}>{mv.words.up}</span>, down = <span className={mv.upGreen ? "text-red-400" : "text-emerald-400"}>{mv.words.down}</span></span>
        </span>
      </Hinted>
      {metricGate?.verdict === "warn" && (
        <Hinted id="perf-metric-gate" span><span className="text-amber-400" data-testid="perf-metric-gate-warn">{metricGate.reason}</span></Hinted>
      )}
      {compositesHidden && (
        <Hinted id="perf-metric-composites" span><span className="text-amber-400 dark:text-amber-400/90" data-testid="perf-metric-composites">Pair rows: price only for now, so they are left out of this {mv.metric} run (basket rows use each basket's weighted-average {mv.metric}).</span></Hinted>
      )}
      {noMetricNames.length > 0 && (
        <Hinted id="perf-metric-missing" span>
          <span className="text-muted-foreground" data-testid="perf-metric-missing" title={noMetricNames.join(", ")}>
            {noMetricNames.length} name{noMetricNames.length === 1 ? "" : "s"} with no {mv.metric}: {noMetricNames.slice(0, 12).join(", ")}{noMetricNames.length > 12 ? ` … +${noMetricNames.length - 12}` : ""}
          </span>
        </Hinted>
      )}
    </div>
  );

  const totalRowCount =
    (viewMode === "periods" || viewMode === "seasonality"
      ? periodsOnMetric ? perfMetricData : perfData
      : viewMode === "monthly"
      ? monthlyData
      : viewMode === "seasonal-patterns"
      ? seasonalData
      : eventData)?.length ?? 0;

  const dlgRow = dlgIdx >= 0 ? sparkRows[dlgIdx] : null;
  return (
    <PathSizeProvider value={PATH_SIZES[pathSize]}>
    <div className="flex flex-col h-full" data-testid="performance-page">
      {/* ── Header ── */}
      <div className="flex flex-col gap-1.5 px-3 py-1.5 border-b border-border bg-card flex-shrink-0">
        <div className="flex items-center gap-2 flex-wrap">
          <PagePresets
            storageKey="reit-viz:performance:presets"
            label="Templates"
            testIdPrefix="perf-presets"
            capture={() => ({ ...serializeState(), basketId: basketScope.basketId, groupScope: group.serialize() })}
            apply={(cfg) => {
              if (!cfg) return;
              hydrateState(cfg);
              // Older templates have no scope: leave the current basket / group alone.
              if (typeof cfg.basketId === "string") setPerfBasketId(cfg.basketId);
              if (cfg.groupScope) hydrateGroup(cfg.groupScope);
            }}
            universe={() => tickerRows.map((r: any) => r.ticker)}
            pin={universePin}
          />
          {/* View tabs */}
          <div className="flex items-center bg-muted rounded p-0.5">
            {VIEW_TABS.map((tab) => (
              <button
                key={tab.key}
                className={`px-2.5 py-0.5 text-[11px] font-medium rounded transition-colors ${
                  viewMode === tab.key
                    ? "bg-background text-foreground shadow-sm"
                    : "text-muted-foreground hover:text-foreground"
                }`}
                onClick={() => {
                  setViewMode(tab.key);
                  setSortKey(
                    tab.key === "monthly"
                      ? "Jan"
                      : tab.key === "events"
                      ? "w_21"
                      : tab.key === "seasonality"
                      ? "Q1"
                      : tab.key === "seasonal-patterns"
                      ? "ticker"
                      : "12M"
                  );
                }}
                data-testid={`view-${tab.key}`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          {/* Metric + change mode (docs/metric-expansion-plan.md M1 + M2): one shared choice for every view. */}
          <div className="flex items-center gap-1.5" data-testid="perf-metric-wrap">
            <Hinted id="perf-metric" span><span className="text-[11px] text-muted-foreground">Run on</span></Hinted>
            <MetricChangeControl
              metric={metric}
              changeMode={changeMode}
              onChange={(v) => {
                const next = normalizeMetricParam(v.metric);
                // The Monthly "touched +X" threshold is in the change unit: a new unit starts at its default.
                const nu = metricView(next, v.changeMode).unit;
                if (nu !== metricMv.unit) setTouchPct(TOUCH_DEFAULT[nu]);
                setMetric(next); setChangeMode(v.changeMode);
              }}
              testIdPrefix="perf"
              density={metricGate}
            />
            {!metricMv.isPrice && gateBusy && <Loader2 className="w-3 h-3 animate-spin text-muted-foreground" />}
          </div>

          {/* Daily / Weekly / Monthly bars (shared/barMode): every view recomputes on period-end closes. */}
          <div className="flex items-center bg-muted rounded p-0.5" data-testid="perf-bars" title="Bars every view runs on. Weekly / Monthly use each week's / month's last close: windows, horizons and Max / Min / Hit are measured on those closes, and a period prices from the bar before it starts.">
            {BAR_MODES.map((b) => (
              <button
                key={b}
                className={`px-2 py-0.5 text-[11px] font-medium rounded transition-colors ${barMode === b ? "bg-background text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground"}`}
                onClick={() => setBarMode(b)}
                aria-pressed={barMode === b}
                data-testid={`perf-bars-${b}`}
              >
                {b === "daily" ? "Daily" : b === "weekly" ? "Weekly" : "Monthly"}
              </button>
            ))}
          </div>

          {/* Period statistic toggle */}
          {viewMode === "periods" && (
            <div className="flex items-center bg-muted rounded p-0.5">
              {([
                { key: "end", label: `End ${uSfx}`, title: mv.isPrice ? "Return from period start to period end" : `Change in ${mv.metric} from period start to period end` },
                { key: "max", label: `Max ${uSfx}`, title: mv.isPrice ? "Highest point TOUCHED within the period vs its start — did it hit +X% at some point, even if it faded?" : `Highest ${mv.metric} touched within the period, as a change from its start` },
                { key: "min", label: `Min ${uSfx}`, title: mv.isPrice ? "Lowest point touched within the period vs its start — worst drawdown from the period start" : `Lowest ${mv.metric} touched within the period, as a change from its start` },
              ] as const).map((s) => (
                <button
                  key={s.key}
                  title={s.title}
                  className={`px-2.5 py-0.5 text-[11px] font-medium rounded transition-colors ${
                    periodStat === s.key ? "bg-background text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground"
                  }`}
                  onClick={() => setPeriodStat(s.key)}
                  data-testid={`period-stat-${s.key}`}
                >
                  {s.label}
                </button>
              ))}
            </div>
          )}

          {/* Custom date range (periods) */}
          {viewMode === "periods" && (
            <div className="flex items-center gap-1.5">
              <span className="text-[11px] text-muted-foreground">Custom:</span>
              <DateInput
                value={customStart}
                onChange={setCustomStart}
                className="h-6 w-32 text-[11px]"
                data-testid="custom-start"
              />
              <span className="text-[11px] text-muted-foreground">to</span>
              <DateInput
                value={customEnd}
                onChange={setCustomEnd}
                className="h-6 w-32 text-[11px]"
                data-testid="custom-end"
              />
            </div>
          )}

          {/* Quarterly statistic toggle */}
          {viewMode === "seasonality" && (
            <div className="flex items-center bg-muted rounded p-0.5">
              {([
                { key: "avg", label: `Avg ${uSfx}`, title: "Average return per calendar quarter across years" },
                { key: "med", label: `Median ${uSfx}`, title: "Median return per calendar quarter across years — the typical year, not dragged around by one huge quarter" },
                { key: "rel", label: "vs Subind", title: "Average quarter return minus the same quarter's subindustry peer mean (self excluded, needs 2+ peers) — the seasonal alpha a long/short trade captures" },
                { key: "relMed", label: "Med vs Subind", title: "Median year of (quarter return minus that quarter's subindustry peer mean) — the typical year's seasonal alpha" },
              ] as const).map((s) => (
                <button
                  key={s.key}
                  title={s.title}
                  className={`px-2.5 py-0.5 text-[11px] font-medium rounded transition-colors ${
                    quarterStat === s.key ? "bg-background text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground"
                  }`}
                  onClick={() => setQuarterStat(s.key)}
                  data-testid={`quarter-stat-${s.key}`}
                >
                  {s.label}
                </button>
              ))}
            </div>
          )}

          {/* Monthly statistic toggle */}
          {viewMode === "monthly" && (
            <div className="flex items-center gap-1.5">
              <div className="flex items-center bg-muted rounded p-0.5">
                {([
                  { key: "avg", label: `Avg ${uSfx}`, title: "Average return per calendar month" },
                  { key: "med", label: `Median ${uSfx}`, title: "Median return per calendar month across years — the typical year, not dragged around by one huge month" },
                  { key: "win", label: "Win %", title: "Share of years the month closed positive — consistency check on the average" },
                  { key: "rel", label: "vs Subind", title: "Average return minus the same-month subindustry peer mean — the seasonal alpha a long/short trade captures" },
                  { key: "relMed", label: "Med vs Subind", title: "Median year of (month return minus that month's subindustry peer mean) — the typical year's seasonal alpha, not dragged around by one outlier year" },
                  { key: "hit", label: `${monthlyHitWording(mv, uSfx).word} ≥${mv.unit === "%" ? "%" : ` ${uSfx}`}`, title: monthlyHitWording(mv, uSfx).title },
                ] as const).map((s) => (
                  <button
                    key={s.key}
                    title={s.title}
                    className={`px-2.5 py-0.5 text-[11px] font-medium rounded transition-colors ${
                      monthlyStat === s.key ? "bg-background text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground"
                    }`}
                    onClick={() => setMonthlyStat(s.key)}
                    data-testid={`monthly-stat-${s.key}`}
                  >
                    {s.label}
                  </button>
                ))}
              </div>
              {monthlyStat === "hit" && (
                <div className="flex items-center gap-1">
                  <Input
                    type="number"
                    min={TOUCH_MIN[mv.unit]}
                    step={mv.unit === "%" ? 0.5 : mv.unit === "bp" ? 5 : mv.unit === "pp" ? 0.05 : 0.1}
                    value={touchPct}
                    onChange={(e) => setTouchPct(e.target.value)}
                    className="h-6 w-14 text-[11px] text-center"
                    title={monthlyHitWording(mv, uSfx).inputTitle}
                    data-testid="monthly-touch-pct"
                  />
                  <span className="text-[11px] text-muted-foreground" data-testid="monthly-touch-unit">{mv.unit === "%" ? "%" : uSfx}</span>
                </div>
              )}
            </div>
          )}

          {/* Event controls */}
          {viewMode === "events" && (
            <div className="flex items-center gap-2 flex-wrap">
              <div className="flex items-center bg-muted rounded p-0.5">
                {["earnings", "ex_div"].map((t) => (
                  <button
                    key={t}
                    className={`px-2 py-0.5 text-[11px] font-medium rounded transition-colors ${
                      eventType === t
                        ? "bg-background text-foreground shadow-sm"
                        : "text-muted-foreground hover:text-foreground"
                    }`}
                    onClick={() => setEventType(t)}
                    data-testid={`event-${t}`}
                  >
                    {EVENT_TYPE_LABELS[t]}
                  </button>
                ))}
              </div>
              <div className="flex items-center bg-muted rounded p-0.5">
                {/* Macro event types from MACRO_EVENT_TYPES constant */}
                {["CPI", "NFP", "FOMC", "GDP"].map((t) => (
                  <button
                    key={t}
                    className={`px-2 py-0.5 text-[11px] font-medium rounded transition-colors ${
                      eventType === t
                        ? "bg-blue-600 text-white shadow-sm"
                        : "text-muted-foreground hover:text-foreground"
                    }`}
                    onClick={() => setEventType(t)}
                    data-testid={`event-${t}`}
                  >
                    {EVENT_TYPE_LABELS[t]}
                  </button>
                ))}
              </div>
              <div className="flex items-center bg-muted rounded p-0.5">
                {(["avg", "median", "winRate"] as const).map((stat) => (
                  <button
                    key={stat}
                    className={`px-2 py-0.5 text-[11px] font-medium rounded transition-colors ${
                      eventStat === stat
                        ? "bg-background text-foreground shadow-sm"
                        : "text-muted-foreground hover:text-foreground"
                    }`}
                    onClick={() => setEventStat(stat)}
                    data-testid={`event-stat-${stat}`}
                  >
                    {stat === "avg" ? "Avg Return" : stat === "median" ? "Median" : "Win Rate"}
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Basket scope + CSV export */}
          <div className="ml-auto flex items-center gap-1.5">
            {viewMode !== "seasonal-patterns" && viewMode !== "regimes" && (
              <div className="flex items-center gap-1">
                <span className="text-[11px] text-muted-foreground">Group:</span>
                <Select value={groupBy} onValueChange={setGroupBy}>
                  <SelectTrigger className="h-6 text-[11px] w-auto min-w-[120px]" data-testid="perf-group-by">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none">None</SelectItem>
                    {getClassTaxonomy().isVisible("economy") && <SelectItem value="economy">{getClassTaxonomy().label("economy")}</SelectItem>}
                    {getClassTaxonomy().isVisible("sector") && <SelectItem value="sector">{getClassTaxonomy().label("sector")}</SelectItem>}
                    {getClassTaxonomy().isVisible("subsector") && <SelectItem value="subsector">{getClassTaxonomy().label("subsector")}</SelectItem>}
                    {getClassTaxonomy().isVisible("industryGroup") && <SelectItem value="industryGroup">{getClassTaxonomy().label("industryGroup")}</SelectItem>}
                    {getClassTaxonomy().isVisible("industry") && <SelectItem value="industry">{getClassTaxonomy().label("industry")}</SelectItem>}
                    {getClassTaxonomy().isVisible("subindustry") && <SelectItem value="subindustry">{getClassTaxonomy().label("subindustry")}</SelectItem>}
                  </SelectContent>
                </Select>
              </div>
            )}
            {(pathView || viewMode === "seasonal-patterns" || viewMode === "seasonal-rank") && (
              <Button
                variant={showPaths ? "default" : "outline"}
                size="sm"
                className="h-6 px-2 text-[11px]"
                onClick={() => setShowPaths((v) => !v)}
                title="Show a small path chart in each row: the price path over the period the view analyses. Hover one for a larger preview; click it for the full chart."
                data-testid="perf-paths-toggle"
              >
                Paths
              </Button>
            )}
            {showPaths && (pathView || viewMode === "seasonal-patterns" || viewMode === "seasonal-rank") && <PathSizeControl value={pathSize} onChange={setPathSize} />}
            <Button
              variant={showBaskets ? "default" : "outline"}
              size="sm"
              className="h-6 px-2 text-[11px]"
              onClick={() => setShowBaskets((v) => !v)}
              data-testid="perf-show-baskets"
              title="Show each basket as a composite row (periods, quarterly, monthly, and seasonal-pattern views)"
            >
              {basketsComputing && <Loader2 className="w-3 h-3 mr-1 animate-spin" />}
              Baskets{showBaskets && baskets.length > 0 ? ` (${basketRowData ? baskets.length : "…"})` : ""}
            </Button>
            {/* Pair ratio rows: robust A/B picker; chips live inside the popover */}
            <div className="flex items-center gap-1">
              <AddPairControl
                tickers={perfData ?? []}
                set={pairSet}
                basketScope={basketScope}
                scopeTickers={scopeNames}
                testIdPrefix="perf-pair"
              />
              {pairDefs.length > 0 && (
                <Button
                  variant={pairsOnly ? "default" : "outline"}
                  size="sm"
                  className="h-6 px-2 text-[11px]"
                  onClick={() => setPairsOnly((v) => !v)}
                  data-testid="perf-pairs-only"
                  title="Show only the pair rows"
                >
                  Pairs only
                </Button>
              )}
              {pairsComputing && <Loader2 className="w-3 h-3 animate-spin text-muted-foreground" />}
              {pairsComputing && pairProgress && <span className="text-[10px] font-mono text-muted-foreground" data-testid="perf-pair-progress">{pairProgress[0]} / {pairProgress[1]}</span>}
              {!pairsComputing && (pairRowData?.skipped.length ?? 0) > 0 && (
                <span className="text-[10px] text-amber-400" title={pairRowData!.skipped.join(", ")} data-testid="perf-pair-skipped">{pairRowData!.skipped.length} pair{pairRowData!.skipped.length === 1 ? "" : "s"} without enough history</span>
              )}
            </div>
            <BasketScopeSelect scope={basketScope} className="h-6 text-[11px] w-auto min-w-[130px]" />
            {viewMode !== "regimes" && (
            <Button
              variant="outline"
              size="sm"
              className="h-6 px-2 text-[11px]"
              onClick={handleExportCsv}
              data-testid="export-csv"
            >
              <Download className="w-3 h-3 mr-1" />
              CSV
            </Button>
            )}
          </div>
        </div>

        {/* Classification filter */}
        <div className="flex items-start gap-1.5 flex-wrap">
          <GroupScopeSlot scope={group}>
            <ClassificationFilters
              filters={filters}
              onFiltersChange={setFilters}
              search={searchText}
              onSearchChange={setSearchText}
              manualTickers={manualTickers}
              onManualTickersChange={setManualTickers}
              filteredCount={displayRows.length}
              totalCount={totalRowCount}
              testIdPrefix="perf"
              extraFilters={geo.geoFilterUI}
            />
          </GroupScopeSlot>
        </div>
        {(group.source === "global" || groupPriceOnly.length > 0) && (groupView ? (
          <GroupRunNote
            loaded={groupRows?.rows.length ?? groupProgress[0]}
            total={groupPriceOnly.length}
            missing={groupRows?.missing ?? []}
            loading={groupFetching}
            stopped={groupRows?.stopped}
            onCancel={() => groupAbort.current?.abort()}
            testId="perf-group-report"
            basis={mv.isPrice || !groupOnMetric ? "Price return in local currency, the same basis as workbook rows." : `Names outside the workbook have price only, so they show "no ${mv.metric}" in this run.`}
          />
        ) : groupPriceOnly.length > 0 && (
          <div className="text-[10px] text-yellow-400" data-testid="perf-group-events-note">
            Event returns need workbook event dates, so the {groupPriceOnly.length.toLocaleString()} price-only names aren't shown in this view.
          </div>
        ))}
        {universePin.state && (
          <UniversePinBanner pin={universePin} liveTickers={liveTickerList} available={poolTickerList} testIdPrefix="perf-pin" />
        )}
      </div>

      {/* ── Content ── */}
      <div className="flex-1 overflow-auto">
        {!mv.isPrice && metricStrip}
        {group.source === "global" && group.isBlank ? (
          <GroupBlankNote scope={group} />
        ) : metricBlocked ? (
          <div className="px-4 py-8 text-center text-xs text-muted-foreground" data-testid="perf-metric-blocked">
            <div className="text-sm text-foreground mb-1">{viewMode === "monthly" ? "Monthly stats" : "Seasonal windows"} can't run on {mv.metric}</div>
            <div>{metricGate?.reason} Pick a metric that updates {viewMode === "monthly" ? "at least monthly" : "daily (a multiple, a yield, an estimate)"} or switch back to Price.</div>
          </div>
        ) : isLoading ? (
          <div className="flex items-center justify-center h-full text-muted-foreground text-sm">
            {viewMode === "seasonal-patterns"
              ? "Detecting seasonal patterns (this may take a moment)..."
              : "Loading..."}
          </div>
        ) : viewMode === "regimes" ? (
          <RegimesSection rows={regimeRows} composites={regimeComposites} basketIdByName={basketIdByName} cfg={regimeCfg} setCfg={patchRegime} mv={mv}
            groupCalls={group.source !== "global" ? { bars: exBarsObj, scope: sgcScope, busy: scopeBarsLoading, busyText: gcLoading } : null} />
        ) : viewMode === "seasonal-rank" ? (
          <>
          {group.source !== "global" && (
            <PerfGroupCalls
              title={`for the next ${seasonalRank.horizon}${mv.isPrice ? "" : ` · ${mv.metric}`}`}
              scores={srGroupScores}
              busy={scopeBarsLoading || (!!exBarsObj && !srGroupScores)}
              busyText={scopeBarsLoading ? `Loading ${mv.isPrice ? "closes" : mv.metric}${exProgress ? ` ${exProgress[0]}/${exProgress[1]}` : ""}…` : "Scoring…"}
              scope={sgcScope}
              fmtScore={(x) => `${x >= 0 ? "+" : ""}${x.toFixed(2)}`}
              scoreNote={mv.isPrice
                ? `Score = each name's point-in-time seasonal score (shrunk t of its excess return vs the equal-weight rest of the scope over the next ${seasonalRank.horizon}, prior years only; this view's min years / lookback / shrink settings).`
                : `Score = each name's point-in-time seasonal score on ${mv.label}: shrunk t of its change minus the equal-weight rest of the scope's over the next ${seasonalRank.horizon}, prior years only. "Outperform" = ${mv.words.up.toLowerCase()} more than the rest (${mv.metric} rises more); "underperform" = ${mv.words.down.toLowerCase()} more.`}
              validateMsg={exBarsObj ? { view: "seasonal-rank", bars: exBarsObj, ...srOpts } : null}
              outcomeLabel={mv.isPrice ? `the group's mean excess return over the next ${seasonalRank.horizon}` : `the group's mean excess change in ${mv.metric} (${mv.unit || "own units"}) over the next ${seasonalRank.horizon}`}
              rangeFor={pgcRangeSR}
              widenDefaults={PGC_WIDEN_DEFAULTS.seasonalRank}
              finding={mv.isPrice ? "Validated 2026-11-13 on prod (1M, non-overlapping checks 2015–2026): 249 calls came true 53% of the time with a mean excess of +0.05% (t 0.0) — no edge, same as the single-name Seasonal Rank test." : undefined}
              unit={mv.unit}
              words={groupWords(mv)}
            />
          )}
          <SeasonalRankSection scanOpts={seasonalScan} rows={baseRows} scanRows={seasonalData} windowRows={rankWindowRows} pageRankBy={seasonal.rankBy} scanBusy={seasonalFetching} loadPaths={loadPathsFor} showPaths={showSeasonalPaths} barsByName={seasonalBarsByName} cfg={seasonalRank} setCfg={patchSeasonalRank}
            pairRows={rankPairRows} pairBars={pairBars} pairCount={pairDefs.length} pairsBusy={pairsComputing} mv={mv} />
          </>
        ) : viewMode === "seasonal-patterns" ? (
          <>
            {/* Sections: Scan settings → Upcoming → Top Bullish → Top Bearish.
                All read seasonalVisible (ticker + window filters, rank, Show N). */}
            <div data-testid="seasonal-patterns-view">
              {group.source !== "global" && (
                <SeasonalGroupCalls
                  rows={seasonalVisible as SeasonalPatternRow[]}
                  exRows={exVisible}
                  exBusy={scopeBarsLoading || exRowsFetching}
                  exProgress={exProgress}
                  exEnabled={sgcEx}
                  onExEnabled={setSgcExPersist}
                  scope={sgcScope}
                  opts={sgcOpts}
                  inRows={inVisible}
                  onPairsFromScope={pairsFromScope}
                  pairCount={pairDefs.length}
                  pairLegs={sgcPairLegs}
                  pairsBusy={pairsComputing}
                  pairProgress={pairProgress}
                  exBars={sgcEx ? exRowData?.bars ?? null : null}
                  scan={seasonalScan}
                  view={seasonalView}
                  mv={mv}
                />
              )}
              <ScanSettingsSection
                monthlyBars={barMode === "monthly"}
                s={seasonal}
                set={patchSeasonal}
                pool={SEASONAL_POOL}
                busy={seasonalFetching || basketsComputing || pairsComputing}
                collapsed={settingsCollapsed}
                onToggle={() => setSettingsCollapsed((c) => !c)}
              />
              <ColumnFilterBar cf={cfSeasonal} shown={displayRows.length} total={baseRows.length} className="px-3 py-1 border-b border-border bg-card/30" />
              <UpcomingWindowsPanel data={seasonalVisible} scan={seasonalScan} view={seasonalView} barsByName={seasonalBarsByName} basketIdByName={basketIdByName} showPaths={showSeasonalPaths} mv={mv} alertRestore={upcomingAlertCfg ?? undefined} onAlertRestored={clearUpcomingAlertCfg} updating={seasonalRowsUpdating} />
              <WindowsSection side="bull" rows={seasonalVisible} pool={seasonalPools.bull} tickerPool={baseRows} cfTicker={cfSeasonal} cfWin={cfBull} rankBy={seasonal.rankBy} showN={seasonal.showN} poolSize={SEASONAL_POOL} minAbsT={seasonal.minAbsT} loadPaths={loadPathsFor} basketIdByName={basketIdByName} showPaths={showSeasonalPaths} barsByName={seasonalBarsByName} mv={mv} updating={seasonalRowsUpdating} />
              <WindowsSection side="bear" rows={seasonalVisible} pool={seasonalPools.bear} tickerPool={baseRows} cfTicker={cfSeasonal} cfWin={cfBear} rankBy={seasonal.rankBy} showN={seasonal.showN} poolSize={SEASONAL_POOL} minAbsT={seasonal.minAbsT} loadPaths={loadPathsFor} basketIdByName={basketIdByName} showPaths={showSeasonalPaths} barsByName={seasonalBarsByName} mv={mv} updating={seasonalRowsUpdating} />
              {displayRows.length === 0 && !isLoading && (
                <div className="text-center py-8 text-muted-foreground text-xs">
                  {baseRows.length > 0 ? "No names match the ticker filters." : "No tickers match the current filters"}
                </div>
              )}
            </div>
          </>
        ) : (
          <>
          {(viewMode === "periods" || viewMode === "seasonality") && group.source !== "global" && (
            <PerfGroupCalls
              title={`over the last ${PGC_LOOKBACKS.find((l) => l.bars === pgcLookback)!.label}${mv.isPrice ? "" : ` · ${mv.metric}`}`}
              scores={momentumGroupScores}
              busy={scopeBarsLoading}
              busyText={gcLoading}
              scope={sgcScope}
              fmtScore={gcFmt(1)}
              scoreNote={`Momentum, not seasonality: score = each name's ${gcWhat} vs the equal-weight rest of the scope over the last ${PGC_LOOKBACKS.find((l) => l.bars === pgcLookback)!.label}. Validate asks whether the leaders kept leading over the next ${PGC_LOOKBACKS.find((l) => l.bars === pgcLookback)!.label}.`}
              unit={mv.unit}
              words={groupWords(mv)}
              controls={
                <div className="flex border border-border rounded">
                  {PGC_LOOKBACKS.map((l) => (
                    <Hinted key={l.bars} id="pgc-lookback"><button onClick={() => setPgcLookback(l.bars)} data-testid={`pgc-lookback-${l.label}`}
                      className={`px-1.5 py-0.5 ${pgcLookback === l.bars ? "bg-primary text-primary-foreground" : "hover:bg-muted"}`}>{l.label}</button></Hinted>
                  ))}
                </div>
              }
              validateMsg={exBarsObj ? { view: "momentum", bars: exBarsObj, lookbackBars: pgcL, ...gcChangeMsg, ...gcBarMsg } : null}
              outcomeLabel={`the group's mean ${gcWhat} over the next ${PGC_LOOKBACKS.find((l) => l.bars === pgcLookback)!.label}`}
              rangeFor={pgcRangeMomentum}
              widenDefaults={PGC_WIDEN_DEFAULTS.momentum}
              finding={mv.isPrice ? "Validated 2026-11-13 on prod (3M, 62 non-overlapping checks 2011–2026): 145 calls came true 52% of the time with a mean excess of −0.22% (t −0.2) — group leadership has not persisted. Read the calls as who has led, not who will." : undefined}
            />
          )}
          {viewMode === "events" && group.source !== "global" && (
            <PerfGroupCalls
              title={`around ${eventType === "ex_div" ? "ex-dividend dates" : eventType === "earnings" ? "earnings" : eventType} (${PGC_EVENT_WINS.find((w) => w.bars === pgcEventWin)!.label})${mv.isPrice ? "" : ` · ${mv.metric}`}`}
              scores={eventGroupScores}
              busy={scopeBarsLoading || !pgcEventsBy}
              busyText={gcLoading}
              scope={sgcScope}
              fmtScore={gcFmt(2)}
              scoreNote={`Score = each name's average ${gcWhat} vs the equal-weight rest of the scope from the event-day ${mv.isPrice ? "close" : "value"} to ${PGC_EVENT_WINS.find((w) => w.bars === pgcEventWin)!.label} later, over every past ${eventType === "ex_div" ? "ex-dividend date" : eventType === "earnings" ? "earnings report" : eventType + " release"} (≥ 4 events).`}
              unit={mv.unit}
              words={groupWords(mv)}
              controls={
                <div className="flex border border-border rounded">
                  {PGC_EVENT_WINS.map((w) => (
                    <Hinted key={w.bars} id="pgc-ewin"><button onClick={() => setPgcEventWin(w.bars)} data-testid={`pgc-ewin-${w.key}`}
                      className={`px-1.5 py-0.5 ${pgcEventWin === w.bars ? "bg-primary text-primary-foreground" : "hover:bg-muted"}`}>{w.label}</button></Hinted>
                  ))}
                </div>
              }
              validateMsg={exBarsObj && pgcEventsBy ? { view: "events", bars: exBarsObj, eventsBy: pgcEventsBy.by, macro: pgcEventsBy.macro, windowBars: pgcW, ...gcChangeMsg, ...gcBarMsg } : null}
              outcomeLabel={mv.isPrice ? "the group's mean excess reaction at the next event" : `the group's mean excess change in ${mv.metric} at the next event`}
              rangeFor={pgcRangeEvents}
              widenDefaults={PGC_WIDEN_DEFAULTS.events}
              finding={mv.isPrice && eventType === "earnings" && pgcEventWin === 5 ?"Validated 2026-11-13 on prod (earnings, +1W, quarterly checks): 31 calls came true only 35% of the time (mean −1.16%, t −1.6) — no edge. Read the calls as how groups have reacted, not how they will." : undefined}
            />
          )}
          {viewMode === "monthly" && group.source !== "global" && (
            <PerfGroupCalls
              title={`in ${PGC_MONTHS[pgcMonth - 1]}${mv.isPrice ? "" : ` · ${mv.metric}`}`}
              scores={monthlyGroupScores}
              busy={scopeBarsLoading}
              busyText={gcLoading}
              scope={sgcScope}
              fmtScore={gcFmt(2)}
              scoreNote={`Score = each name's average ${gcWhat} vs the equal-weight rest of the scope in ${PGC_MONTHS[pgcMonth - 1]}, over every complete prior year (≥ 5 years).`}
              unit={mv.unit}
              words={groupWords(mv)}
              controls={
                <div className="flex border border-border rounded">
                  {([0, 1] as const).map((o) => (
                    <Hinted key={o} id="pgc-month"><button onClick={() => setPgcMonthOffset(o)} data-testid={`pgc-month-${o === 0 ? "this" : "next"}`}
                      className={`px-1.5 py-0.5 ${pgcMonthOffset === o ? "bg-primary text-primary-foreground" : "hover:bg-muted"}`}>{o === 0 ? "This month" : "Next month"}</button></Hinted>
                  ))}
                </div>
              }
              validateMsg={exBarsObj ? { view: "monthly", bars: exBarsObj, minYears: 5, ...gcChangeMsg, ...gcBarMsg } : null}
              outcomeLabel={`the group's mean ${gcWhat} in that month of that year`}
              rangeFor={pgcRangeMonthly}
              widenDefaults={PGC_WIDEN_DEFAULTS.monthly}
              finding={mv.isPrice ? "Validated 2026-11-13 on prod (142 monthly checks 2015–2026): 233 calls came true 55% of the time with a mean excess of +0.02% (t 0.0) — no edge. Read the calls as where month-of-year history clusters, not a forecast." : undefined}
            />
          )}
          <ColumnFilterBar cf={cfMain} shown={displayRows.length} total={baseRows.length} className="px-3 py-1 border-b border-border bg-card/30" />
          {/* Windowed past 200 rows; short tables render as before. */}
          <TableWindow count={renderItems.length} threshold={200} testId="performance-table-window">{(w) => (
          <table className="w-full text-xs" data-testid="performance-table">
            <thead className="sticky top-0 bg-card border-b border-border z-20">
              <tr>
                {colHeader("ticker", "Ticker", "text-left sticky left-0 bg-card z-20")}
                {showPaths && pathView && (
                  <th className="px-1 py-1.5 text-left text-[10px] font-medium text-muted-foreground whitespace-nowrap" data-testid="perf-path-col">
                    <Hinted id="perf-col-path" hint={pathColHint(viewMode as "periods" | "seasonality" | "monthly" | "events", pcx)} span><span>{PATH_COL_HEADER}</span></Hinted>
                  </th>
                )}
                {colHeader("name", "Name", "text-left")}
                {viewMode === "periods" && (
                  <>
                    {(() => { const d = lastCloseCol(pcx); return colHeader("lastClose", d.header, "text-right", d.hint); })()}
                    {PERIOD_COLUMNS.map((col) => { const d = periodCol(col, periodStat, pcx); return colHeader(col, d.header, "text-right", d.hint); })}
                    {customStart && customEnd && (() => { const d = periodCol(null, periodStat, pcx); return colHeader("custom", d.header, "text-right", d.hint); })()}
                  </>
                )}
                {viewMode === "seasonality" && (
                  <>
                    {(() => { const d = lastCloseCol(pcx); return colHeader("lastClose", d.header, "text-right", d.hint); })()}
                    {QUARTER_COLUMNS.map((col) => { const d = quarterCol(col, quarterStat, pcx); return colHeader(col, d.header, "text-right", d.hint); })}
                  </>
                )}
                {viewMode === "monthly" && (
                  <>
                    {MONTHLY_LABELS.map((col: string, mi: number) => {
                      const d = monthCol(col, monthlyStat, touchNum, pcx);
                      return colHeader(col, d.header, `text-right ${mi === new Date().getMonth() ? "!text-primary" : ""}`, d.hint);
                    })}
                    {(() => { const d = yearsCol(pcx); return colHeader("yearsOfData", d.header, "text-right", d.hint); })()}
                  </>
                )}
                {viewMode === "events" && (
                  <>
                    {colHeader("eventCount", EVENTS_COL.header, "text-right", EVENTS_COL.hint)}
                    {eventHasPreWindows(eventType as EventType) && (
                      <>
                        {EVENT_WINDOWS_PRE.map((w: number) => { const d = eventCol(EVENT_WINDOW_LABELS[w], w, eventStat as "avg" | "median" | "winRate", pcx); return colHeader(`w_${w}`, d.header, "text-right", d.hint); })}
                        <th className="px-0.5 py-1.5 w-[1px] bg-border/50" />
                      </>
                    )}
                    {EVENT_WINDOWS_POST.map((w: number) => { const d = eventCol(EVENT_WINDOW_LABELS[w], w, eventStat as "avg" | "median" | "winRate", pcx); return colHeader(`w_${w}`, d.header, "text-right", d.hint); })}
                  </>
                )}
              </tr>
            </thead>
            <tbody>
              <SpacerRow height={w.padTop} colSpan={99} />
              {renderItems.slice(w.start, w.end).map((item: any, k: number) => {
                const idx = w.start + k;
                if (item.type === "group") return (
                  <tr
                    key={`grp-${item.label}`}
                    className="bg-muted/50 cursor-pointer hover:bg-muted/70 transition-colors"
                    onClick={() => toggleGroup(item.label)}
                    data-testid={`perf-group-${item.label}`}
                  >
                    <td colSpan={99} className="px-2 py-1 text-[11px] font-semibold">
                      <span className="text-muted-foreground text-[10px] mr-1.5">{collapsedGroups.has(item.label) ? "▶" : "▼"}</span>
                      {item.label} <span className="text-[10px] font-normal text-muted-foreground">({item.count})</span>
                    </td>
                  </tr>
                );
                const row = item.row;
                return (
                <Fragment key={row.ticker}>
                <tr
                  className={`border-b border-border/50 hover:bg-accent/50 transition-colors ${idx % 2 === 0 ? "" : "bg-muted/20"}`}
                  data-testid={`perf-row-${row.ticker}`}
                >
                  <td className={`px-2 py-1.5 font-mono font-semibold text-xs sticky left-0 bg-inherit whitespace-nowrap ${row.isBasket ? "text-amber-300" : ""}`}>
                    {row.ticker}
                    {(() => {
                      const comp = compositeChartSymbol(row, basketIdByName);
                      const sym = comp ? comp.sym : row.isBasket ? null : row.ticker;
                      return <OpenInChartsButton ticker={sym} label={comp?.label} source="Event Lab · Performance" testId={`perf-open-charts-${row.ticker}`} className="ml-1.5" />;
                    })()}
                  </td>
                  {showPaths && pathView && (
                    <td className="px-1 py-1">
                      <SparkCell
                        id={row.ticker}
                        q={sparks}
                        testId={`perf-spark-${row.ticker}`}
                        none={viewMode === "events" ? "No events of this type with enough bars around them" : mv.isPrice ? "Not enough price history for this path" : `Not enough ${mv.metric} history for this path`}
                        render={(sp) => {
                          const open = () => setPathDlg({ ticker: row.ticker, key: defaultPathKey() });
                          const fmt = (v: number) => (mv.isPrice ? `${v >= 0 ? "+" : ""}${v.toFixed(1)}%` : fmtChange(v, mv.unit, 1));
                          if (sp.kind === "periods") return (
                            <Sparkline values={sp.data.path} marks={sp.data.ticks.map((t) => ({ frac: t.frac, label: t.key }))} onClick={open} testId={`perf-spark-${row.ticker}`} fmt={fmt}
                              labelAt={(i) => { const f = i / Math.max(1, sp.data.path.length - 1); return customStart && customEnd ? `${Math.round(f * 100)}% through` : f >= 1 ? "latest" : `${Math.round((1 - f) * 52)}w ago`; }}
                              title={`${row.ticker} · ${customStart && customEnd ? "custom range" : "last 12 months"}${sp.data.finals["12M"] != null && !(customStart && customEnd) ? ` (${fmt(sp.data.finals["12M"]!)})` : ""} · ticks: 6M · 3M · 1M · 1W starts`} />
                          );
                          if (sp.kind === "calendar") {
                            const cur = viewMode === "seasonality" ? Math.floor(new Date().getMonth() / 3) : new Date().getMonth();
                            const seg = sp.data.segments[cur];
                            return (
                              <Sparkline values={sp.data.path} highlight={seg ? [seg.from, seg.to] : undefined} marks={sp.data.segments.slice(1).map((g) => ({ frac: g.from, label: g.key }))} fmt={fmt}
                                labelAt={(i) => { const f = i / Math.max(1, sp.data.path.length - 1); return sp.data.segments.find((g) => f >= g.from && f <= g.to)?.key ?? ""; }}
                                onClick={open} testId={`perf-spark-${row.ticker}`} title={`${row.ticker} · average year (chained average ${viewMode === "seasonality" ? "quarter" : "month"} paths); shaded = now`} caption="average year · shaded = the current period" />
                            );
                          }
                          return (
                            <Sparkline values={sp.mean} zeroFrac={sp.zero} fmt={fmt} labelAt={(i) => { const d = Math.round((i / (sp.mean.length - 1)) * 84) - 21; return `${d >= 0 ? "+" : ""}${d}d`; }}
                              onClick={open} testId={`perf-spark-${row.ticker}`} title={`${row.ticker} · average path around ${sp.n} events (−1M … +3M)`} caption="average path · amber = event day" />
                          );
                        }}
                      />
                    </td>
                  )}
                  <td className="px-2 py-1.5 text-xs text-muted-foreground max-w-[200px] truncate" title={row.name}>{row.name}</td>
                  {/* A metric run: names without the metric say so (never a price fallback). */}
                  {!mv.isPrice && row.noMetric ? (
                    <td colSpan={98} className="px-2 py-1.5 text-[11px] text-muted-foreground italic" data-testid={`perf-nometric-${row.ticker}`}>no {mv.metric}</td>
                  ) : (<>
                  {viewMode === "periods" && (
                    <>
                      <td className="px-2 py-1.5 text-right font-mono text-xs tabular-nums">
                        {row.lastClose !== null ? (mv.isPrice ? `$${row.lastClose.toFixed(2)}` : Number(row.lastClose).toFixed(2)) : "-"}
                      </td>
                      {PERIOD_COLUMNS.map((col) => (
                        <td key={col} className="px-2 py-1.5 text-right cursor-pointer" onClick={() => openPath(row.ticker, col)} data-testid={`perf-cell-${row.ticker}-${col}`}>
                          <ReturnCell value={periodStat === "end" ? row[col] : row[`${col}${periodStat === "max" ? "Max" : "Min"}`] ?? null} unit={mv.unit} upGreen={mv.upGreen} />
                        </td>
                      ))}
                      {customStart && customEnd && (
                        <td className="px-2 py-1.5 text-right cursor-pointer" onClick={() => openPath(row.ticker, "custom")}>
                          <ReturnCell value={periodStat === "end" ? row.custom : row[`custom${periodStat === "max" ? "Max" : "Min"}`] ?? null} unit={mv.unit} upGreen={mv.upGreen} />
                        </td>
                      )}
                    </>
                  )}
                  {viewMode === "seasonality" && (
                    <>
                      <td className="px-2 py-1.5 text-right font-mono text-xs tabular-nums">
                        {row.lastClose !== null ? (mv.isPrice ? `$${row.lastClose.toFixed(2)}` : Number(row.lastClose).toFixed(2)) : "-"}
                      </td>
                      {QUARTER_COLUMNS.map((col) => (
                        <td key={col} className="px-2 py-1.5 text-right cursor-pointer" onClick={() => openPath(row.ticker, col)} data-testid={`perf-cell-${row.ticker}-${col}`}>
                          <HeatCell value={row[`${col}${QUARTER_STAT_SUFFIX[quarterStat]}`] ?? null} unit={mv.unit} upGreen={mv.upGreen} />
                        </td>
                      ))}
                    </>
                  )}
                  {viewMode === "monthly" && (
                    <>
                      {MONTHLY_LABELS.map((col: string, mi: number) => (
                        <td key={col} className={`px-2 py-1.5 text-right cursor-pointer ${mi === new Date().getMonth() ? "bg-primary/5" : ""}`} onClick={() => openPath(row.ticker, col)} data-testid={`perf-cell-${row.ticker}-${col}`}>
                          {monthlyStat === "win" || monthlyStat === "hit" ? (
                            <WinRateCell value={row[`${col}${monthlyStat === "win" ? "Win" : "Hit"}`] ?? null} upGreen={mv.upGreen} />
                          ) : (
                            <HeatCell value={row[`${col}${MONTHLY_STAT_SUFFIX[monthlyStat]}`] ?? null} unit={mv.unit} upGreen={mv.upGreen} />
                          )}
                        </td>
                      ))}
                      <td className="px-2 py-1.5 text-right font-mono text-xs text-muted-foreground tabular-nums">
                        {row.yearsOfData}
                      </td>
                    </>
                  )}
                  {viewMode === "events" && (
                    <>
                      <td className="px-2 py-1.5 text-right font-mono text-xs text-muted-foreground tabular-nums">{row.eventCount}</td>
                      {eventHasPreWindows(eventType as EventType) && (
                        <>
                          {EVENT_WINDOWS_PRE.map((w: number) => {
                            const val = row[eventStat]?.[w] ?? null;
                            return (
                              <td key={w} className="px-2 py-1.5 text-right">
                                {eventStat === "winRate" ? <ReturnCell value={val} suffix="%" /> : <HeatCell value={val} unit={mv.unit} upGreen={mv.upGreen} />}
                              </td>
                            );
                          })}
                          <td className="px-0 py-1.5 w-[1px] bg-border/50" />
                        </>
                      )}
                      {EVENT_WINDOWS_POST.map((w: number) => {
                        const val = row[eventStat]?.[w] ?? null;
                        return (
                          <td key={w} className="px-2 py-1.5 text-right cursor-pointer" onClick={() => openPath(row.ticker, "events")} data-testid={`perf-cell-${row.ticker}-${w}`}>
                            {eventStat === "winRate" ? <ReturnCell value={val} suffix="%" /> : <HeatCell value={val} unit={mv.unit} upGreen={mv.upGreen} />}
                          </td>
                        );
                      })}
                    </>
                  )}
                  </>)}
                </tr>
                {pathOpen && pathOpen.ticker === row.ticker && pathView && (
                  <tr className="border-b border-border" data-testid={`perf-path-row-${row.ticker}`}>
                    <td colSpan={99} className="p-0">
                      {pathPanelFor(row, pathOpen.key, "inline")}
                    </td>
                  </tr>
                )}
                </Fragment>
                );
              })}
              <SpacerRow height={w.padBottom} colSpan={99} />
              {displayRows.length === 0 && !isLoading && (
                <tr>
                  <td colSpan={20} className="text-center py-8 text-muted-foreground">
                    {baseRows.length > 0 ? "No rows match the column filters." : "No tickers match the current filters"}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
          )}</TableWindow>
          </>
        )}
      </div>
      {/* Sparkline click → the full path, large; ← / → step through the table's rows. */}
      {pathDlg && dlgRow && pathView && (
        <PathDialog
          open
          onClose={() => setPathDlg(null)}
          index={dlgIdx}
          count={sparkRows.length}
          onStep={stepPathDlg}
          title={`${dlgRow.ticker}${dlgRow.name ? ` · ${dlgRow.name}` : ""}`}
        >
          {pathPanelFor(dlgRow, pathDlg.key, "dialog")}
        </PathDialog>
      )}
    </div>
    </PathSizeProvider>
  );
}
