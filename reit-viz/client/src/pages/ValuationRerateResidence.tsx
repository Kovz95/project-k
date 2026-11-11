// Re-Rate + Residence — the merged valuation-history explorer. One table, one
// data pass, per ticker × metric: where the metric sits now (level / richness /
// z), what a ±X% move does to it (pro-forma + how rare that level is), the
// implied moves to its historical anchors (median / rich / cheap ends), and how
// much time it has actually LIVED at each level (occupancy bands, tail visits,
// and the forward return that followed). Everything is oriented to "richness":
// 100 = most expensive vs own history, 0 = cheapest, regardless of the metric.
//
// Phase X1 (docs/valuation-pairs-consolidation-plan.md): the retired
// /valuation page lives here as the "Level" column family (Mean / Std / Pctile /
// Prem% / Trail), the z-band quick chips, the 2Y/7Y/10Y + custom lookbacks,
// CSV, templates and the "Valuation" view (`/valuation` opens it).
// Phase X2: the retired /distributions page lives here as the View control
// (Table / Small multiples / Overlay / Box / Peers now — components/valuation/
// DistributionViews over the series already loaded per cell), the Level /
// Returns distribution basis, the "Tails" column family (ann σ / skew / exKurt /
// VaR5 / CVaR5 of each series' daily log-returns) and the breadth strip
// (`/distributions` opens the Small-multiples view).
import { visibleClassKey, visibleLevelsOf } from "@/lib/classTaxonomy";
import { sendRerateToCharts } from "@/lib/chartIndicatorHandoff";
import { useState, useMemo, useCallback, useEffect, Fragment } from "react";
import { useWorkspaceTab } from "@/lib/workspaceContext";
import { useLocation } from "wouter";
import { useQuery } from "@tanstack/react-query";
import { getMetricSeries, formatMetricDisplay, getDates, prefetchMetricSeries } from "@/lib/dataService";

// Every name × a few series: slim records (only the series read), never the
// ~5 MB full record per ticker. Loops prime one record per name first.
const slimSeries = (ticker: string, metric: string) => getMetricSeries(ticker, metric, { slim: true });
import { isFreshTime, useFreshnessAxis, staleSince } from "@/lib/freshness";
import { useFundamentalPeriods, periodLabelFor } from "@/lib/fundamentalPeriods";
import PeriodChip from "@/components/PeriodChip";
import { useUniverse } from "@/lib/universeContext";
import { usePersistedState } from "@/lib/persistedState";
import { useGeoFilter } from "@/lib/useGeoFilter";
import { useCollapsedGroups } from "@/lib/useCollapsedGroups";
import { useColumnFilters, type FilterColumn } from "@/lib/columnFilters";
import { ColumnFilterBar, ColumnFilterButton } from "@/components/ColumnFilter";
import { navigateToPairs } from "@/lib/navigateToPairs";
import { OpenInChartsButton } from "@/components/OpenInChartsButton";
import {
  PAIR_RATIO_METRIC, ratioSeries, unorderedPairs, type PairBasis,
} from "@/lib/pairValuation";
import RerateMetricPicker from "@/components/RerateMetricPicker";
import { useBasketScope, BasketScopeSelect, BasketLeftOutNote } from "@/components/BasketScopeSelect";
import {
  ClassFilterRow, classFilterChoices, deserializeClassFilters, hasClassFilters, matchesClassFilters, serializeClassFilters, type ClassFilters,
} from "@/components/ClassificationFilters";
import { CLASSIFICATION_FIELDS } from "@/lib/classFilterCore";
import { Hinted } from "@/components/Hinted";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import { Input } from "@/components/ui/input";
import { ArrowUp, ArrowDown, ArrowUpDown, Info, LineChart, X, ChevronLeft, Download } from "lucide-react";
import { PairDetailCharts } from "@/components/pairs/PairDetailCharts";
import { HistorySparkline } from "@/components/valuation/HistorySparkline";
import { PagePresets } from "@/components/PagePresets";
import { useUniversePin } from "@/lib/universePin";
import { UniversePinBanner } from "@/components/UniversePinBanner";
import {
  computeReturns, computeReturnDist, computeLevelDist, buildPeerData, scoreOwnHistory,
  SmallMultiplesView, OverlayView, BoxView, PeerView, RegimeStrip, fmtRetPct,
  type DistResult,
} from "@/components/valuation/DistributionViews";
import { computeTailStats, type TailStats } from "@/lib/valuationContext";
import type { ActiveIndicators } from "@/components/ChartPane";
import {
  LOOKBACKS, lookbackLabel, getRerateMetric, buildRerateRow, computeCriticalLevels, impliedMoveToMultiple,
  type RerateRow, type RerateMetric, type CriticalLevel, type CriticalLevels,
} from "@/lib/valuationRerate";
import { computeAllMAs } from "@/lib/maUtils";
import { MA_TYPES } from "@/lib/maEngine";
import {
  buildResidence, RESIDENCE_BAND_LABELS, type ResidenceResult, type PctBasis,
} from "@/lib/percentileResidence";
import { fixedNoNegZero } from "@/lib/dataService";
import { HORIZONS, richOf, computeRerateCell, rerateCellRich, type TickerMetaLite, type IndAnchor, type Cell, type RerateCellSettings } from "@/lib/rerateEngine";
import { AlertMeButton } from "@/components/AlertMeButton";
import { useAlertApply } from "@/lib/alerts";


const GROUP_LEVELS: { value: string; label: string }[] = [
  { value: "none", label: "No grouping" },
  ...CLASSIFICATION_FIELDS.map((f) => ({ value: f.key as string, label: f.label })),
];
type GroupLevel = string;

// Filters saved before multi-select lived under this unscoped key.
const LEGACY_CLASS_FILTERS_KEY = "reit-viz:vrr:classFilters";
function initialClassFilters(): Record<string, string[]> {
  let old: unknown = null;
  try { old = JSON.parse(localStorage.getItem(LEGACY_CLASS_FILTERS_KEY) ?? "null"); } catch {}
  return serializeClassFilters(deserializeClassFilters(old));
}

// Pair runs above this wait for a click. It is the most the old 90-leg cap
// allowed; nothing is dropped past it.
const PAIR_CONFIRM_ABOVE = 4005;

// One table row per ticker; per metric it carries BOTH stat families computed
// from the same series (either may be null on thin history).
type MultiRow = { meta: TickerMetaLite; byMetric: Record<string, Cell> };

// ── formatting / color helpers ─────────────────────────────────────────────
// Metric levels (getMetricSeries → display units) use the shared metric
// formatter; pass metricKey=null for A/B ratio rows, which aren't metric units.
const fmtVal = (v: number | undefined, metricKey: string | null) => {
  if (v === undefined || !Number.isFinite(v)) return "—";
  if (metricKey) return formatMetricDisplay(v, metricKey) || "—";
  return Math.abs(v) >= 100 ? v.toFixed(0) : v.toFixed(Math.abs(v) < 10 ? 2 : 1);
};
/** Metric key for level formatting — null on pair (A/B ratio) rows. */
const valKey = (meta: TickerMetaLite, m: { key: string }): string | null => (meta.legA ? null : m.key);
const fmtPct = (v: number | undefined) => (v !== undefined && Number.isFinite(v) ? fixedNoNegZero(v, 0) : "—");
const fmtMove = (v: number | undefined) => (v !== undefined && Number.isFinite(v) ? `${v >= 0 ? "+" : ""}${fixedNoNegZero(v, 0)}%` : "—");
const fmtZ = (v: number | undefined) => (v !== undefined && Number.isFinite(v) ? `${v >= 0 ? "+" : ""}${v.toFixed(2)}` : "—");
const fmtRet = (v: number | undefined) => (v !== undefined && Number.isFinite(v) ? `${v >= 0 ? "+" : ""}${fixedNoNegZero(v, 1)}%` : "—");
const fmtNum = (v: number | undefined) => (v !== undefined && Number.isFinite(v) ? v.toFixed(0) : "—");

// richness: 100 = expensive/red, 0 = cheap/green — one convention everywhere
const richColor = (r: number | undefined) =>
  r === undefined || !Number.isFinite(r) ? "text-muted-foreground" : r >= 75 ? "text-red-400" : r >= 40 ? "text-amber-400" : "text-emerald-400";
const moveColor = (v: number | undefined) =>
  v === undefined || !Number.isFinite(v) ? "text-muted-foreground" : v > 0 ? "text-emerald-400" : v < 0 ? "text-red-400" : "text-muted-foreground";
const retColor = moveColor;

// Level family (the retired Valuation page): % premium / discount of the
// current value vs the lookback mean.
const premOf = (rr: RerateRow | null): number =>
  rr && rr.stats.mean !== 0 ? ((rr.m0 - rr.stats.mean) / rr.stats.mean) * 100 : NaN;

/** z-band quick filter (bounds inclusive; null = open) — written into the
 *  per-column filter of the sort metric's z column. */
interface ZBand { zMin: number | null; zMax: number | null }
const Z_BANDS: { key: string; label: string; zMin: number | null; zMax: number | null }[] = [
  { key: "all", label: "All", zMin: null, zMax: null },
  { key: "le-2", label: "≤ −2σ", zMin: null, zMax: -2 },
  { key: "-2to-1", label: "−2 to −1σ", zMin: -2, zMax: -1 },
  { key: "le-1", label: "≤ −1σ", zMin: null, zMax: -1 },
  { key: "fair", label: "−1 to +1σ", zMin: -1, zMax: 1 },
  { key: "ge1", label: "≥ +1σ", zMin: 1, zMax: null },
  { key: "1to2", label: "+1 to +2σ", zMin: 1, zMax: 2 },
  { key: "ge2", label: "≥ +2σ", zMin: 2, zMax: null },
];
const zBandExpr = (b: ZBand): string | undefined =>
  b.zMin !== null && b.zMax !== null ? `${b.zMin}..${b.zMax}` : b.zMin !== null ? `>=${b.zMin}` : b.zMax !== null ? `<=${b.zMax}` : undefined;
const parseZBand = (expr: unknown): ZBand => {
  const s = typeof expr === "string" ? expr.replace(/\s+/g, "") : "";
  let m = s.match(/^(-?\d+(?:\.\d+)?)\.\.(-?\d+(?:\.\d+)?)$/);
  if (m) return { zMin: parseFloat(m[1]), zMax: parseFloat(m[2]) };
  m = s.match(/^>=(-?\d+(?:\.\d+)?)$/);
  if (m) return { zMin: parseFloat(m[1]), zMax: null };
  m = s.match(/^<=(-?\d+(?:\.\d+)?)$/);
  if (m) return { zMin: null, zMax: parseFloat(m[1]) };
  return { zMin: null, zMax: null };
};
const sameBand = (a: ZBand, b: ZBand) => a.zMin === b.zMin && a.zMax === b.zMax;

const rrOf = (rr: RerateRow | null): number =>
  rr && Math.abs(rr.toCheap) > 0 && Number.isFinite(rr.toRich) ? rr.toRich / Math.abs(rr.toCheap) : NaN;

// Critical-mode reward:risk = upside room to resistance ÷ downside room to support.
const critRatio = (rr: RerateRow | null): number => {
  const s = rr?.critical?.support?.move, r = rr?.critical?.resistance?.move;
  return s !== undefined && r !== undefined && Math.abs(s) > 1e-6 && Number.isFinite(r) ? Math.abs(r) / Math.abs(s) : NaN;
};
const critTitle = (lvl: CriticalLevel | null | undefined, side: string, metricKey: string | null): string =>
  lvl ? `${side}: ${lvl.label} @ ${fmtVal(lvl.price, metricKey)} · ${fmtMove(lvl.move)} away · rich ${fmtPct(lvl.rich)}%` : `No ${side.toLowerCase()} level detected`;

const MIN_TAIL_N = 60;
const BAND_COLORS = ["#34d399", "#6ee7b7", "#fcd34d", "#fbbf24", "#f87171", "#ef4444"];
function OccupancyBar({ residence, wide = false }: { residence: number[]; wide?: boolean }) {
  return (
    <div className={`flex h-3 ${wide ? "w-full h-5" : "w-28"} rounded-sm overflow-hidden border border-border/40`} title={residence.map((p, i) => `${RESIDENCE_BAND_LABELS[i]}: ${p.toFixed(0)}%`).join("  ·  ")}>
      {residence.map((p, i) => (
        <div key={i} style={{ width: `${p}%`, backgroundColor: BAND_COLORS[i] }} className="flex items-center justify-center">
          {wide && p >= 8 && <span className="text-[8px] text-black/70 font-bold">{p.toFixed(0)}%</span>}
        </div>
      ))}
    </div>
  );
}

type SortCol =
  | "ticker"
  // core (level + pro-forma)
  | "m0" | "rich" | "z" | "proForma" | "pfRich" | "seen"
  // level family (Valuation): own-history mean / σ / raw percentile / premium
  | "mean" | "std" | "pctile" | "prem"
  // tails family (Distributions): the series' daily log-return shape
  | "annVol" | "skew" | "exKurt" | "var5" | "cvar5"
  // re-rate room
  | "toMedian" | "toRich" | "toCheap" | "rr"
  // residence
  | "richPctTime" | "cheapPctTime" | "richCount" | "cheapCount" | "fwdRich" | "fwdCheap" | "edge";
const FWD_COLS = new Set<SortCol>(["fwdRich", "fwdCheap", "edge"]);

type DistView = "table" | "small" | "overlay" | "box" | "peers";
const DIST_VIEWS: { key: DistView; label: string }[] = [
  { key: "table", label: "Table" }, { key: "small", label: "Small multiples" }, { key: "overlay", label: "Overlay" },
  { key: "box", label: "Box / Violin" }, { key: "peers", label: "Peers now" },
];

export default function ValuationRerateResidence({ initialTemplate }: { initialTemplate?: "valuation" | "distributions" } = {}) {
  // Parsed fundamentals: "2Q26" chip after the Now value.
  const fundPeriods = useFundamentalPeriods();
  const [, setLocation] = useLocation();
  const { filteredTickersList } = useUniverse();
  // View-defining controls persist across reloads.
  const [metricKeys, setMetricKeys] = usePersistedState<string[]>("reit-viz:vrr:metricKeys", ["P/FFO FY2"]);
  const [pctMove, setPctMove] = usePersistedState("reit-viz:vrr:pctMove", 20);
  // Scenario anchor: a fixed % move, the nearest critical levels (support /
  // resistance), or a specific indicator level (e.g. EMA 200 / Hull 50) computed
  // on price or the multiple.
  const [levelMode, setLevelMode] = usePersistedState<"percent" | "critical" | "indicator">("reit-viz:vrr:levelMode", "percent");
  const criticalMode = levelMode === "critical";
  const indicatorMode = levelMode === "indicator";
  // Indicator anchor config.
  const [indMaType, setIndMaType] = usePersistedState("reit-viz:vrr:indMaType", "EMA");
  const [indMaPeriod, setIndMaPeriod] = usePersistedState("reit-viz:vrr:indMaPeriod", 200);
  const [indBasis, setIndBasis] = usePersistedState<"price" | "metric">("reit-viz:vrr:indBasis", "price");
  const indLabel = `${indMaType}${indMaPeriod}`;
  const [lookbackDays, setLookbackDays] = usePersistedState("reit-viz:vrr:lookbackDays", 1260);
  const [basis, setBasis] = usePersistedState<PctBasis>("reit-viz:vrr:basis", "trailing");
  const [horizon, setHorizon] = usePersistedState("reit-viz:vrr:horizon", 63);
  const [showLevel, setShowLevel] = usePersistedState("reit-viz:vrr:showLevel", false);
  const [showTails, setShowTails] = usePersistedState("reit-viz:vrr:showTails", false);
  // Distribution views (the retired Distributions page) over the sort metric.
  const [view, setView] = usePersistedState<DistView>("reit-viz:vrr:view", "table");
  const [bins, setBins] = usePersistedState("reit-viz:vrr:bins", 30);
  const [distBasis, setDistBasis] = usePersistedState<"level" | "returns">("reit-viz:vrr:distBasis", "level");
  const [peerGroup, setPeerGroup] = usePersistedState<"all" | "subind">("reit-viz:vrr:peerGroup", "all");
  const [hoverTicker, setHoverTicker] = useState<string | null>(null);
  const [showRerate, setShowRerate] = usePersistedState("reit-viz:vrr:showRerate", true);
  const [showResidence, setShowResidence] = usePersistedState("reit-viz:vrr:showResidence", true);
  const [groupBy, setGroupBy] = usePersistedState<GroupLevel>("reit-viz:vrr:groupBy", "none");
  const grpCollapse = useCollapsedGroups("reit-viz:vrr:collapsed-v1");
  const [search, setSearch] = useState("");
  const [pairMode, setPairMode] = usePersistedState("reit-viz:vrr:pairMode", false);
  const [pairBasis, setPairBasis] = usePersistedState<PairBasis>("reit-viz:vrr:pairBasis", "price");
  // User-pinned pair rows ("A/B") shown alongside single-ticker rows: per
  // selected metric, the A÷B ratio of the two names' MULTIPLES runs through the
  // same rerate/residence math, with forward returns on the A/B PRICE ratio.
  const [customPairs, setCustomPairs] = usePersistedState<string[]>("reit-viz:rerate-pairs", []);
  const addCustomPair = (raw: string) => {
    const m = raw.trim().toUpperCase().match(/^([A-Z0-9.\-]{1,12})\s*\/\s*([A-Z0-9.\-]{1,12})$/);
    if (!m || m[1] === m[2]) return;
    const key = `${m[1]}/${m[2]}`;
    setCustomPairs((prev) => (prev.includes(key) ? prev : [...prev, key]));
  };
  // Stored as arrays; "class-filters" in the key makes it mode-scoped (SCOPED_KEYS).
  const [classFiltersRaw, setClassFiltersRaw] = usePersistedState<Record<string, string[]>>("reit-viz:vrr:class-filters-v2", initialClassFilters());
  const classFilters = useMemo(() => deserializeClassFilters(classFiltersRaw), [classFiltersRaw]);
  const setClassFilters = useCallback((f: ClassFilters) => setClassFiltersRaw(serializeClassFilters(f)), [setClassFiltersRaw]);
  const [sortCol, setSortCol] = useState<SortCol>("rich");
  const [sortMetric, setSortMetric] = useState<string | null>(null);
  const [sortDir, setSortDir] = useState<"asc" | "desc">("desc");
  const [detail, setDetail] = useState<{ meta: TickerMetaLite; cell: Cell; metric: RerateMetric } | null>(null);
  // Modal's "Chart + Indicators" (pair rows): series overlay + persisted picks.
  const [detailCharts, setDetailCharts] = useState(false);
  const [detailIndicators, setDetailIndicators] = usePersistedState<Record<string, ActiveIndicators>>("reit-viz:vrr:detail-indicators", {});

  // Refetch the pair's metric-ratio series (the modal's Cell only retains a
  // dateless `trailing` array) using the SAME recipe as the row queries:
  // pairMode+price basis → close ratio, otherwise the metric's own ratio.
  const detailKey = detail && detailCharts && detail.meta.legA && detail.meta.legB
    ? { a: detail.meta.legA, b: detail.meta.legB, k: pairMode && pairBasis === "price" ? "close" : detail.metric.key }
    : null;
  // Stale pair ratio → the header shows when the data ends, not a "Now".
  const freshAxis = useFreshnessAxis();
  const { data: detailChartData } = useQuery({
    queryKey: ["vrr-detail-charts", detailKey?.a, detailKey?.b, detailKey?.k, basis, lookbackDays],
    enabled: !!detailKey,
    staleTime: 5 * 60_000,
    queryFn: async () => {
      const [sA, sB] = await Promise.all([
        slimSeries(detailKey!.a, detailKey!.k).catch(() => []),
        slimSeries(detailKey!.b, detailKey!.k).catch(() => []),
      ]);
      const ratio = ratioSeries(sA, sB);
      const n = ratio.length;
      if (n < 30) return { ratio, z: [] as { time: string; value: number | null }[], lastZ: null as number | null };
      // z in the SAME reference frame as the table: expanding vs full history,
      // or rolling `lookbackDays` window (population σ, min 30 obs).
      const pre = new Float64Array(n + 1);
      const pre2 = new Float64Array(n + 1);
      for (let i = 0; i < n; i++) {
        pre[i + 1] = pre[i] + ratio[i].value;
        pre2[i + 1] = pre2[i] + ratio[i].value * ratio[i].value;
      }
      const win = basis === "expanding" ? Number.POSITIVE_INFINITY : lookbackDays;
      const z = ratio.map((pt, i) => {
        const lo = Number.isFinite(win) ? Math.max(0, i - (win as number) + 1) : 0;
        const cnt = i - lo + 1;
        if (cnt < 30) return { time: pt.time, value: null as number | null };
        const mean = (pre[i + 1] - pre[lo]) / cnt;
        const sd = Math.sqrt(Math.max(0, (pre2[i + 1] - pre2[lo]) / cnt - mean * mean));
        if (sd < 1e-9) return { time: pt.time, value: null as number | null };
        return { time: pt.time, value: (pt.value - mean) / sd };
      });
      let lastZ: number | null = null;
      for (let i = z.length - 1; i >= 0; i--) {
        if (z[i].value != null) { lastZ = z[i].value; break; }
      }
      return { ratio, z, lastZ };
    },
  });
  const detailDataEnds = useMemo(
    () => (detailKey ? staleSince(detailChartData?.ratio, detailKey.k, freshAxis) : null),
    [detailChartData, detailKey?.k, freshAxis],
  );

  // Critical levels for the open detail row — reuse the table's precomputed value in
  // Critical mode, else compute on demand so the modal shows them in % Move mode too.
  const detailCritical: CriticalLevels | null = useMemo(() => {
    if (!detail) return null;
    const { rr, trailing } = detail.cell;
    if (rr?.critical) return rr.critical;
    if (rr && trailing) return computeCriticalLevels(trailing.filter(Number.isFinite), rr.m0, detail.metric);
    return null;
  }, [detail]);

  // At least one column family stays on.
  const toggleSection = (which: "level" | "tails" | "rerate" | "residence") => {
    const next = { level: showLevel, tails: showTails, rerate: showRerate, residence: showResidence };
    next[which] = !next[which];
    if (!next.level && !next.tails && !next.rerate && !next.residence) return;
    setShowLevel(next.level); setShowTails(next.tails); setShowRerate(next.rerate); setShowResidence(next.residence);
  };

  // The retired /valuation page as a view: one metric, Level columns only,
  // trailing history, sorted by z ascending (cheapest first).
  const applyValuationTemplate = useCallback(() => {
    setPairMode(false);
    setShowLevel(true); setShowRerate(false); setShowResidence(false);
    setBasis("trailing"); setLevelMode("percent");
    setSortCol("z"); setSortMetric(null); setSortDir("asc");
    setMetricKeys((keys) => (keys.length > 1 ? [keys[0]] : keys));
  }, [setPairMode, setShowLevel, setShowRerate, setShowResidence, setBasis, setLevelMode, setMetricKeys]);
  // The retired /distributions page as a view: small multiples of one metric.
  const applyDistributionsTemplate = useCallback(() => {
    setPairMode(false);
    setView("small"); setDistBasis("level");
    setMetricKeys((keys) => (keys.length > 1 ? [keys[0]] : keys));
  }, [setPairMode, setView, setDistBasis, setMetricKeys]);

  const setMetrics = (keys: string[]) => setMetricKeys(keys.length ? keys : metricKeys);
  const removeMetric = (key: string) =>
    setMetricKeys(metricKeys.length > 1 ? metricKeys.filter((k) => k !== key) : metricKeys);
  const metrics = useMemo(() => metricKeys.map((k) => getRerateMetric(k)), [metricKeys]);
  const pairRatioMetric: RerateMetric = useMemo(
    () => ({ ...PAIR_RATIO_METRIC, label: pairBasis === "price" ? "A/B Price Ratio" : `A/B ${metricKeys[0]} Ratio` }),
    [pairBasis, metricKeys],
  );
  const effMetrics = pairMode ? [pairRatioMetric] : metrics;
  const effMetricKeys = pairMode ? [PAIR_RATIO_METRIC.key] : metricKeys;
  const effSortMetric = pairMode
    ? PAIR_RATIO_METRIC.key
    : (sortMetric && metricKeys.includes(sortMetric) ? sortMetric : metricKeys[0]);

  const tickers = useMemo(
    () => filteredTickersList.map((t) => ({
      ticker: t.ticker, name: t.name,
      economy: t.economy, sector: t.sector, subsector: t.subsector,
      industryGroup: t.industryGroup, industry: t.industry, subindustry: t.subindustry,
    })),
    [filteredTickersList],
  );
  const tickerKey = useMemo(() => tickers.map((t) => t.ticker).sort().join(","), [tickers]);
  const geo = useGeoFilter(tickers, "vrr-geo");
  const basketScope = useBasketScope("reit-viz:basket-scope:val-rerate-residence");
  const universePin = useUniversePin();

  const classChoices = useMemo(() => classFilterChoices(tickers, classFilters), [tickers, classFilters]);
  const classNoMatch = useMemo(
    () => hasClassFilters(classFilters) && tickers.length > 0 && !tickers.some((t) => matchesClassFilters(t, classFilters)),
    [tickers, classFilters],
  );

  // Both stat families from ONE series fetch per ticker × metric.
  const rerateSettings: RerateCellSettings = { basis, lookbackDays, pctMove, levelMode, indMaType, indMaPeriod, indBasis };
  const computeCell = (
    meta: { ticker: string; name: string } & Partial<TickerMetaLite>,
    series: { time: string; value: number }[],
    close: { time: string; value: number }[],
    metric: RerateMetric,
    axis: string[],
    freshKey: string = metric.key,
  ): Cell | null => computeRerateCell(meta, series, close, metric, axis, rerateSettings, freshKey);

  const metricsSig = metricKeys.join("|");
  const { data: singleRows = [], isLoading: singleLoading } = useQuery({
    queryKey: ["vrr-single", metricsSig, basis, lookbackDays, pctMove, levelMode, indMaType, indMaPeriod, indBasis, tickerKey],
    queryFn: async () => {
      const out: MultiRow[] = [];
      const axis = await getDates().catch(() => [] as string[]);
      const batchSize = 12;
      for (let b = 0; b < tickers.length; b += batchSize) {
        const batch = tickers.slice(b, b + batchSize);
        const results = await Promise.all(batch.map(async (t) => {
          await prefetchMetricSeries(t.ticker, ["close", ...metricKeys]);
          const close = await slimSeries(t.ticker, "close").catch(() => []);
          const byMetric: Record<string, Cell> = {};
          for (const mk of metricKeys) {
            const m = getRerateMetric(mk);
            const series = await slimSeries(t.ticker, mk).catch(() => []);
            const cell = computeCell(t, series, close, m, axis);
            if (cell) byMetric[mk] = cell;
          }
          return Object.keys(byMetric).length ? { meta: t, byMetric } : null;
        }));
        for (const r of results) if (r) out.push(r);
      }
      return out;
    },
    enabled: !pairMode && tickers.length > 0 && metricKeys.length > 0,
  });

  // Pairs: every name in scope forms the legs (pairs grow as n²).
  // The universe under the live definition (class / geo / basket / search).
  const liveLegs = useMemo(() => {
    const q = search.trim().toUpperCase();
    return tickers
      .filter((t) => matchesClassFilters(t, classFilters))
      .filter((t) => geo.matchesGeo(t.ticker))
      .filter((t) => basketScope.inScope(t.ticker))
      .filter((t) => !q || t.ticker.includes(q) || t.name.toUpperCase().includes(q))
      .sort((a, b) => a.ticker.localeCompare(b.ticker));
  }, [tickers, classFilters, geo.matchesGeo, basketScope.members, search]);
  // A template's exact saved list replaces the live definition (lib/universePin).
  const pairLegs = useMemo(
    () => (universePin.exact ? universePin.pick(tickers, (t) => t.ticker).sort((a, b) => a.ticker.localeCompare(b.ticker)) : liveLegs),
    [universePin.exact, universePin.pick, tickers, liveLegs],
  );
  const liveLegTickers = useMemo(() => liveLegs.map((t) => t.ticker), [liveLegs]);
  const poolTickers = useMemo(() => tickers.map((t) => t.ticker), [tickers]);
  const pairMetricKey = metricKeys[0];
  const pairLegKey = useMemo(() => pairLegs.map((t) => t.ticker).join(","), [pairLegs]);
  const pairCount = (pairLegs.length * (pairLegs.length - 1)) / 2;
  const [confirmedLegKey, setConfirmedLegKey] = useState<string | null>(null);
  const pairRunWaiting = pairMode && pairCount > PAIR_CONFIRM_ABOVE && confirmedLegKey !== pairLegKey;

  const { data: pairRows = [], isLoading: pairLoading } = useQuery({
    queryKey: ["vrr-pairs", pairBasis, pairMetricKey, basis, lookbackDays, pctMove, levelMode, indMaType, indMaPeriod, indBasis, pairLegKey],
    queryFn: async ({ signal }) => {
      const seriesKey = pairBasis === "price" ? "close" : pairMetricKey;
      const seriesByTicker = new Map<string, { time: string; value: number }[]>();
      const batchSize = 12;
      for (let b = 0; b < pairLegs.length; b += batchSize) {
        const batch = pairLegs.slice(b, b + batchSize);
        await Promise.all(batch.map(async (t) => {
          seriesByTicker.set(t.ticker, await slimSeries(t.ticker, seriesKey).catch(() => []));
        }));
      }
      const out: MultiRow[] = [];
      const axis = await getDates().catch(() => [] as string[]);
      const pairs = unorderedPairs(pairLegs);
      for (let i = 0; i < pairs.length; i++) {
        const [A, B] = pairs[i];
        const ratio = ratioSeries(seriesByTicker.get(A.ticker) || [], seriesByTicker.get(B.ticker) || []);
        if (ratio.length < 30) continue;
        const meta: TickerMetaLite = {
          ticker: `${A.ticker}/${B.ticker}`, name: `${A.name} / ${B.name}`,
          economy: A.economy, sector: A.sector, subsector: A.subsector,
          industryGroup: A.industryGroup, industry: A.industry, subindustry: A.subindustry,
          legA: A.ticker, legB: B.ticker,
        };
        // Forward returns are the ratio's own (pass ratio as the "close").
        const cell = computeCell(meta, ratio, ratio, PAIR_RATIO_METRIC, axis, seriesKey);
        if (cell) out.push({ meta, byMetric: { [PAIR_RATIO_METRIC.key]: cell } });
        if (i % 200 === 199) {
          await new Promise((r) => setTimeout(r));
          // A long run stops when its filters change or the page closes.
          if (signal.aborted) throw new DOMException("Pair run replaced", "AbortError");
        }
      }
      return out;
    },
    enabled: pairMode && !pairRunWaiting && pairLegs.length >= 2 && (pairBasis === "price" || !!pairMetricKey),
  });

  // User-pinned pair rows (single mode): multiple-ratio series judged against
  // its own history, forward returns conditioned on the price ratio. A pair ×
  // metric where either leg lacks the metric is skipped quietly.
  const customPairsSig = customPairs.join("|");
  const { data: customPairRows = [] } = useQuery({
    queryKey: ["vrr-custom-pairs", metricsSig, basis, lookbackDays, pctMove, levelMode, indMaType, indMaPeriod, indBasis, customPairsSig, tickerKey],
    queryFn: async () => {
      const out: MultiRow[] = [];
      const axis = await getDates().catch(() => [] as string[]);
      for (const pairKey of customPairs) {
        const [a, b] = pairKey.split("/");
        await Promise.all([a, b].map((leg) => prefetchMetricSeries(leg, ["close", ...metricKeys])));
        const [closeA, closeB] = await Promise.all([
          slimSeries(a, "close").catch(() => []),
          slimSeries(b, "close").catch(() => []),
        ]);
        const priceRatio = ratioSeries(closeA, closeB);
        if (priceRatio.length < 30) continue;
        const A = tickers.find((t) => t.ticker === a), B = tickers.find((t) => t.ticker === b);
        const meta: TickerMetaLite = {
          ticker: pairKey, name: `${A?.name ?? a} / ${B?.name ?? b}`,
          economy: A?.economy ?? "", sector: A?.sector ?? "", subsector: A?.subsector ?? "",
          industryGroup: A?.industryGroup ?? "", industry: A?.industry ?? "", subindustry: A?.subindustry ?? "",
          legA: a, legB: b,
        };
        const byMetric: Record<string, Cell> = {};
        for (const mk of metricKeys) {
          const m = getRerateMetric(mk);
          const [sA, sB] = await Promise.all([
            slimSeries(a, mk).catch(() => []),
            slimSeries(b, mk).catch(() => []),
          ]);
          if (!sA.length || !sB.length) continue;
          const mulRatio = ratioSeries(sA, sB);
          if (mulRatio.length < 30) continue;
          // Same orientation as the underlying metric: for direct multiples a
          // LOW ratio = A cheap vs B; for yields the reading inverts with it.
          const cell = computeCell(meta, mulRatio, priceRatio, m, axis);
          if (cell) byMetric[mk] = cell;
        }
        if (Object.keys(byMetric).length) out.push({ meta, byMetric });
      }
      return out;
    },
    enabled: !pairMode && customPairs.length > 0 && metricKeys.length > 0,
  });

  const rows = pairMode ? pairRows : singleRows;
  const isLoading = pairMode ? pairLoading : singleLoading;

  // Unified richness for a cell (residence's as-of value wins; falls back to the
  // re-rate percentile converted to the richness orientation).
  const cellRich = rerateCellRich;
  const cellPfRich = (c: Cell | undefined, m: RerateMetric): number =>
    c?.res ? c.res.proFormaRich : c?.rr ? richOf(c.rr.proFormaPctile, m.lowIsCheap) : NaN;

  const tailReliable = (c: Cell | undefined, col: SortCol): boolean => {
    const f = c?.res?.fwd[horizon];
    if (!f) return false;
    return (col === "fwdCheap" ? f.cheap.n : f.rich.n) >= MIN_TAIL_N;
  };

  // Indicator anchor sorts only when the pro-forma multiple is defined — matches
  // the cell render (a "—" trio must sort as absent, not by its residual move/rich).
  const indSortOk = (c: Cell) => !!c.indAnchor && Number.isFinite(c.rr?.proForma);

  const sortValue = (row: MultiRow, col: SortCol): number | string => {
    if (col === "ticker") return row.meta.ticker;
    return cellValue(row, col, effSortMetric) ?? -Infinity;
  };

  // Tails family: shape of each cell's daily log-returns over the lookback
  // (lib/valuationContext.computeTailStats), computed once per cell when shown.
  const tailsByKey = useMemo(() => {
    const m = new Map<string, TailStats>();
    if (!showTails && !(view !== "table" && distBasis === "returns")) return m;
    for (const r of [...rows, ...customPairRows]) {
      for (const [mk, c] of Object.entries(r.byMetric)) {
        const rets = computeReturns((c.trailing ?? []).filter(Number.isFinite));
        if (rets.length >= 5) m.set(`${r.meta.ticker}|${mk}`, computeTailStats(rets));
      }
    }
    return m;
  }, [rows, customPairRows, showTails, view, distBasis]);

  // Raw value of one (column, metric) cell — shared by the sort and the column
  // filters (null = absent; the sort maps that to −Infinity).
  const cellValue = (row: MultiRow, col: SortCol, metricKey: string): number | null => {
    const c = row.byMetric[metricKey];
    if (!c) return null;
    const m = effMetrics[effMetricKeys.indexOf(metricKey)] ?? effMetrics[0];
    let v: number;
    switch (col) {
      case "m0": v = c.rr?.m0 ?? c.res?.m0 ?? NaN; break;
      case "rich": v = cellRich(c, m); break;
      case "z": v = c.rr?.nowZ ?? NaN; break;
      case "mean": v = c.rr?.stats.mean ?? NaN; break;
      case "std": v = c.rr?.stats.std ?? NaN; break;
      case "pctile": v = c.rr?.nowPctile ?? NaN; break;
      case "prem": v = premOf(c.rr); break;
      case "annVol": v = tailsByKey.get(`${row.meta.ticker}|${metricKey}`)?.annVol ?? NaN; break;
      case "skew": v = tailsByKey.get(`${row.meta.ticker}|${metricKey}`)?.skew ?? NaN; break;
      case "exKurt": v = tailsByKey.get(`${row.meta.ticker}|${metricKey}`)?.exKurt ?? NaN; break;
      case "var5": v = tailsByKey.get(`${row.meta.ticker}|${metricKey}`)?.var5 ?? NaN; break;
      case "cvar5": v = tailsByKey.get(`${row.meta.ticker}|${metricKey}`)?.cvar5 ?? NaN; break;
      case "proForma": v = indicatorMode ? (indSortOk(c) ? (c.rr?.proForma ?? NaN) : NaN) : criticalMode ? (c.rr?.critical?.support?.move ?? NaN) : (c.rr?.proForma ?? NaN); break;
      case "pfRich": v = indicatorMode ? (indSortOk(c) ? cellPfRich(c, m) : NaN) : criticalMode ? (c.rr?.critical?.resistance?.move ?? NaN) : cellPfRich(c, m); break;
      case "seen": v = indicatorMode ? (indSortOk(c) ? (c.indAnchor?.move ?? NaN) : NaN) : criticalMode ? critRatio(c.rr) : (c.res?.proFormaFreqRicher ?? NaN); break;
      case "toMedian": v = c.rr?.toMedian ?? NaN; break;
      case "toRich": v = c.rr?.toRich ?? NaN; break;
      case "toCheap": v = c.rr?.toCheap ?? NaN; break;
      case "rr": v = rrOf(c.rr); break;
      case "richPctTime": v = c.res?.richPctTime ?? NaN; break;
      case "cheapPctTime": v = c.res?.cheapPctTime ?? NaN; break;
      case "richCount": v = c.res?.richCount ?? NaN; break;
      case "cheapCount": v = c.res?.cheapCount ?? NaN; break;
      case "fwdRich": v = c.res?.fwd[horizon]?.rich.median ?? NaN; break;
      case "fwdCheap": v = c.res?.fwd[horizon]?.cheap.median ?? NaN; break;
      case "edge": {
        const f = c.res?.fwd[horizon];
        v = f ? f.rich.median - f.base.median : NaN; break;
      }
      default: v = NaN;
    }
    return Number.isFinite(v) ? v : null;
  };

  // Per-column filters. Keys mirror the sort: "ticker", else `${col}:${metricKey}`
  // for every (column, metric) currently shown — filters on hidden columns
  // (other mode / section / metric) are kept but ignored.
  const filterColumns = useMemo<FilterColumn<MultiRow>[]>(() => {
    const out: FilterColumn<MultiRow>[] = [{ key: "ticker", type: "text", label: pairMode ? "Pair" : "Ticker", get: (r) => r.meta.ticker }];
    const anchorCols: [SortCol, string][] = indicatorMode
      ? [["proForma", `@${indLabel}`], ["pfRich", "Rich% @ind"], ["seen", "→Mv"]]
      : criticalMode
        ? [["proForma", "↓Supp"], ["pfRich", "↑Res"], ["seen", "S↔R"]]
        : [["proForma", `@${fmtMove(pctMove)}`], ["pfRich", "PF Rich%"], ["seen", "Seen%"]];
    const cols: [SortCol, string][] = [
      ["m0", "Now"], ["rich", "Rich%"], ["z", "z"],
      ...(showLevel ? [["mean", "Mean"], ["std", "Std"], ["pctile", "Pctile"], ["prem", "Prem%"]] as [SortCol, string][] : []),
      ...(showTails ? [["annVol", "Ann.σ"], ["skew", "Skew"], ["exKurt", "ExKurt"], ["var5", "VaR5"], ["cvar5", "CVaR5"]] as [SortCol, string][] : []),
      ...anchorCols,
      ...(showRerate ? [["toMedian", "→Med"], ["toRich", "↑Rich"], ["toCheap", "↓Cheap"], ["rr", "R:R"]] as [SortCol, string][] : []),
      ...(showResidence ? [["richPctTime", "≥90%"], ["cheapPctTime", "≤10%"], ["richCount", "Runs≥90"], ["cheapCount", "Runs≤10"],
        ["fwdRich", "Fwd@90"], ["fwdCheap", "Fwd@10"], ["edge", "Edge"]] as [SortCol, string][] : []),
    ];
    for (const m of effMetrics) {
      for (const [col, label] of cols) {
        out.push({
          key: `${col}:${m.key}`, type: "num",
          label: effMetrics.length > 1 ? `${label} (${m.label})` : label,
          get: (r) => cellValue(r, col, m.key),
        });
      }
    }
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [metrics, pairRatioMetric, pairMode, levelMode, indLabel, pctMove, showLevel, showTails, tailsByKey, showRerate, showResidence, horizon, indBasis]);
  const cf = useColumnFilters(filterColumns, { persistKey: "val-rerate-residence" });

  // z-band quick filter = the sort metric's z column filter (so it shows in the
  // filter bar and clears from there too).
  const zKey = `z:${effSortMetric}`;
  const zBand = useMemo(() => parseZBand(cf.filters[zKey]), [cf.filters, zKey]);
  const zBandOn = zBand.zMin !== null || zBand.zMax !== null;
  const setZBand = (b: ZBand) => cf.setFilter(zKey, zBandExpr(b));

  // ── Workspace save/restore ──
  const serializeVrr = useCallback(() => ({
    metricKeys, pctMove, levelMode, indMaType, indMaPeriod, indBasis, lookbackDays, basis, horizon,
    showLevel, showTails, showRerate, showResidence, view, bins, distBasis, peerGroup,
    groupBy, search, pairMode, pairBasis, customPairs, classFilters: classFiltersRaw,
    sortCol, sortMetric, sortDir, detailIndicators,
    basketId: basketScope.basketId,
    geoNations: [...geo.state.nations],
    geoExchanges: [...geo.state.exchanges],
    colFilters: cf.filters,
    universePin: universePin.serialize(),
  }), [metricKeys, pctMove, levelMode, indMaType, indMaPeriod, indBasis, lookbackDays, basis, horizon,
    showLevel, showTails, showRerate, showResidence, view, bins, distBasis, peerGroup,
    groupBy, search, pairMode, pairBasis, customPairs, classFiltersRaw,
    sortCol, sortMetric, sortDir, detailIndicators, basketScope.basketId, geo.state.nations, geo.state.exchanges, cf.filters, universePin.serialize]);
  const restoreVrr = useCallback((s: any) => {
    if (!s || typeof s !== "object") return;
    const num = (v: any) => typeof v === "number" && Number.isFinite(v);
    if (Array.isArray(s.metricKeys) && s.metricKeys.length > 0) setMetricKeys(s.metricKeys.filter((k: any) => typeof k === "string"));
    if (num(s.pctMove)) setPctMove(s.pctMove);
    if (s.levelMode === "percent" || s.levelMode === "critical" || s.levelMode === "indicator") setLevelMode(s.levelMode);
    if (typeof s.indMaType === "string") setIndMaType(s.indMaType);
    if (num(s.indMaPeriod)) setIndMaPeriod(s.indMaPeriod);
    if (s.indBasis === "price" || s.indBasis === "metric") setIndBasis(s.indBasis);
    if (num(s.lookbackDays)) setLookbackDays(s.lookbackDays);
    if (typeof s.basis === "string") setBasis(s.basis);
    if (num(s.horizon)) setHorizon(s.horizon);
    if (typeof s.showLevel === "boolean") setShowLevel(s.showLevel);
    if (typeof s.showTails === "boolean") setShowTails(s.showTails);
    if (DIST_VIEWS.some((v) => v.key === s.view)) setView(s.view);
    if (num(s.bins) && s.bins >= 10 && s.bins <= 80) setBins(s.bins);
    if (s.distBasis === "level" || s.distBasis === "returns") setDistBasis(s.distBasis);
    if (s.peerGroup === "all" || s.peerGroup === "subind") setPeerGroup(s.peerGroup);
    if (typeof s.showRerate === "boolean") setShowRerate(s.showRerate);
    if (typeof s.showResidence === "boolean") setShowResidence(s.showResidence);
    if (typeof s.groupBy === "string") setGroupBy(s.groupBy);
    if (typeof s.search === "string") setSearch(s.search);
    if (typeof s.pairMode === "boolean") setPairMode(s.pairMode);
    if (typeof s.pairBasis === "string") setPairBasis(s.pairBasis);
    if (Array.isArray(s.customPairs)) setCustomPairs(s.customPairs.filter((p: any) => typeof p === "string"));
    if (s.classFilters && typeof s.classFilters === "object") setClassFilters(deserializeClassFilters(s.classFilters));
    if (typeof s.sortCol === "string") setSortCol(s.sortCol);
    if (s.sortMetric === null || typeof s.sortMetric === "string") setSortMetric(s.sortMetric);
    if (s.sortDir === "asc" || s.sortDir === "desc") setSortDir(s.sortDir);
    if (s.detailIndicators && typeof s.detailIndicators === "object") setDetailIndicators(s.detailIndicators);
    if (typeof s.basketId === "string") basketScope.setBasketId(s.basketId);
    if (Array.isArray(s.geoNations)) geo.setNations(new Set(s.geoNations));
    if (Array.isArray(s.geoExchanges)) geo.setExchanges(new Set(s.geoExchanges));
    if (s.colFilters !== undefined) cf.setAll(s.colFilters);
    if ("universePin" in s) universePin.hydrate(s.universePin);
  }, [setMetricKeys, setPctMove, setLevelMode, setIndMaType, setIndMaPeriod, setIndBasis, setLookbackDays, setBasis,
    setHorizon, setShowLevel, setShowTails, setView, setBins, setDistBasis, setPeerGroup, setShowRerate, setShowResidence, setGroupBy, setPairMode, setPairBasis, setCustomPairs, setClassFilters,
    setDetailIndicators, basketScope.setBasketId, geo.setNations, geo.setExchanges, cf.setAll, universePin.hydrate]);
  useWorkspaceTab("val-rerate", serializeVrr, restoreVrr);
  useAlertApply("page:val-rerate", restoreVrr);
  // Alias entrances (/valuation, /distributions): declared AFTER the workspace
  // / alert restores so this effect runs last and the template wins on that
  // visit (a Re-Rate tab visited earlier in the session restores its own view).
  useEffect(() => {
    if (initialTemplate === "valuation") applyValuationTemplate();
    else if (initialTemplate === "distributions") applyDistributionsTemplate();
  }, [initialTemplate, applyValuationTemplate, applyDistributionsTemplate]);

  // Page-level filters (class / geo / basket / search) → baseRows; column
  // filters on top; then sort → visible; grouping runs on `visible`.
  const baseRows = useMemo(() => {
    const q = search.trim().toUpperCase();
    const pinSet = universePin.set;
    let r = pairMode
      ? rows.slice()
      // Pinned pair rows bypass the universe filters (they're explicit picks).
      : [...customPairRows, ...rows.filter((x) => pinSet
          // A template's exact saved list replaces the live definition.
          ? pinSet.has(x.meta.ticker.toUpperCase())
          : matchesClassFilters(x.meta, classFilters)
            && geo.matchesGeo(x.meta.ticker)
            && basketScope.inScope(x.meta.ticker))];
    if (q && !(pinSet && !pairMode)) r = r.filter((x) => x.meta.ticker.includes(q) || x.meta.name.toUpperCase().includes(q));
    return r;
  }, [rows, customPairRows, search, classFilters, geo.matchesGeo, basketScope.members, pairMode, universePin.set]);

  const visible = useMemo(() => {
    const r = cf.apply(baseRows).slice().sort((a, b) => {
      if (FWD_COLS.has(sortCol)) {
        const ra = tailReliable(a.byMetric[effSortMetric], sortCol), rb = tailReliable(b.byMetric[effSortMetric], sortCol);
        if (ra !== rb) return ra ? -1 : 1;
      }
      const av = sortValue(a, sortCol), bv = sortValue(b, sortCol);
      const cmp = typeof av === "string" || typeof bv === "string"
        ? String(av).localeCompare(String(bv)) : (av as number) - (bv as number);
      return sortDir === "asc" ? cmp : -cmp;
    });
    return r;
  }, [baseRows, cf.apply, sortCol, effSortMetric, sortDir, horizon]);

  // Cheap / Fair / Rich counts on the in-scope rows (before the column
  // filters, so the chips stay stable while a band is applied), orientation-
  // aware: for a yield a LOW z is the rich side.
  const sortMetricDef = effMetrics[effMetricKeys.indexOf(effSortMetric)] ?? effMetrics[0];
  const zSummary = useMemo(() => {
    const zs = baseRows.map((r) => r.byMetric[effSortMetric]?.rr?.nowZ).filter((z): z is number => typeof z === "number" && Number.isFinite(z));
    if (!zs.length) return null;
    const low = zs.filter((z) => z <= -1).length, high = zs.filter((z) => z >= 1).length;
    const lowIsCheap = sortMetricDef?.lowIsCheap ?? true;
    const sorted = [...zs].sort((a, b) => a - b);
    return {
      cheap: lowIsCheap ? low : high, rich: lowIsCheap ? high : low, fair: zs.length - low - high,
      cheapBand: lowIsCheap ? { zMin: null, zMax: -1 } : { zMin: 1, zMax: null },
      richBand: lowIsCheap ? { zMin: 1, zMax: null } : { zMin: null, zMax: -1 },
      medianZ: sorted[Math.floor(sorted.length / 2)], n: zs.length,
    };
  }, [baseRows, effSortMetric, sortMetricDef]);

  // Distribution views over the visible rows' sort-metric series (Level =
  // the metric over the lookback; Returns = its daily log-returns + tails).
  const distMetricKey = pairMode ? "" : effSortMetric; // "" = ratio, not metric units
  const distResults = useMemo<DistResult[]>(() => {
    if (view === "table") return [];
    const out: DistResult[] = [];
    for (const r of visible) {
      const c = r.byMetric[effSortMetric];
      const vals = (c?.trailing ?? []).filter(Number.isFinite);
      if (!c) continue;
      const d = distBasis === "returns"
        ? computeReturnDist(r.meta.ticker, vals, bins)
        : computeLevelDist(r.meta.ticker, vals, c.rr?.m0 ?? c.res?.m0 ?? vals[vals.length - 1], bins);
      if (d) out.push(d);
    }
    return out;
  }, [view, visible, effSortMetric, distBasis, bins]);
  const distLowIsCheap = sortMetricDef?.lowIsCheap ?? true;
  const distScored = useMemo(() => scoreOwnHistory(distResults, distLowIsCheap), [distResults, distLowIsCheap]);
  const peerData = useMemo(() => {
    if (view !== "peers") return null;
    const subind = new Map(visible.map((r) => [r.meta.ticker, r.meta.subindustry]));
    return buildPeerData(distResults.map((d) => ({ ticker: d.ticker, value: d.current })), (t) => subind.get(t), peerGroup, distLowIsCheap, bins, distMetricKey || "ratio", distBasis === "returns");
  }, [view, visible, distResults, peerGroup, distLowIsCheap, bins, distMetricKey, distBasis]);

  const grouped = useMemo(() => {
    if (groupBy === "none") return null;
    const map = new Map<string, MultiRow[]>();
    for (const r of visible) {
      const key = ((r.meta as any)[groupBy] as string) || "—";
      (map.get(key) ?? map.set(key, []).get(key)!).push(r);
    }
    return [...map.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  }, [visible, groupBy]);

  const isActiveSort = (col: SortCol, metricKey: string | null) =>
    sortCol === col && (col === "ticker" || (metricKey ?? effMetricKeys[0]) === effSortMetric);
  const toggleSort = (col: SortCol, metricKey: string | null) => {
    if (isActiveSort(col, metricKey)) setSortDir((d) => (d === "asc" ? "desc" : "asc"));
    else { setSortCol(col); setSortMetric(metricKey); setSortDir(col === "ticker" ? "asc" : "desc"); }
  };
  const SortIcon = ({ col, metricKey }: { col: SortCol; metricKey: string | null }) =>
    !isActiveSort(col, metricKey) ? <ArrowUpDown className="w-3 h-3 inline opacity-40" />
      : sortDir === "asc" ? <ArrowUp className="w-3 h-3 inline" /> : <ArrowDown className="w-3 h-3 inline" />;
  const Th = ({ col, label, title, metricKey, sep }: { col: SortCol; label: string; title?: string; metricKey: string; sep?: boolean }) => (
    <th className={`px-2 py-1 text-right whitespace-nowrap cursor-pointer hover:text-foreground select-none ${sep ? "border-l border-border/60" : ""}`}
      onClick={() => toggleSort(col, metricKey)} title={title}>
      <span className="inline-flex items-center gap-1">{label} <SortIcon col={col} metricKey={metricKey} /><ColumnFilterButton cf={cf} columnKey={`${col}:${metricKey}`} rows={baseRows} /></span>
    </th>
  );

  const hLabel = HORIZONS.find((h) => h.days === horizon)?.label ?? "";
  const colsPerMetric = 6 + (showLevel ? 5 : 0) + (showTails ? 5 : 0) + (showRerate ? 4 : 0) + (showResidence ? 8 : 0);
  const totalCols = 2 + effMetrics.length * colsPerMetric;

  const metricHeaderCells = (m: RerateMetric) => (
    <>
      {/* Level + pro-forma (always) */}
      {Th({ col: "m0", label: "Now", title: "Current value", metricKey: m.key, sep: true })}
      {Th({ col: "rich", label: "Rich%", title: "Richness percentile vs own history (100 = most expensive, 0 = cheapest; orientation-aware)", metricKey: m.key })}
      {Th({ col: "z", label: "z", title: "Current z-score vs history", metricKey: m.key })}
      {/* Level family (the retired Valuation page) */}
      {showLevel && (
        <>
          {Th({ col: "mean", label: "Mean", title: "Mean of the lookback history", metricKey: m.key, sep: true })}
          {Th({ col: "std", label: "Std", title: "Sample standard deviation of the lookback history", metricKey: m.key })}
          {Th({ col: "pctile", label: "Pctile", title: "Raw percentile of the current value in its history (0 = lowest reading, 100 = highest; Rich% is the orientation-aware version)", metricKey: m.key })}
          {Th({ col: "prem", label: "Prem%", title: "Premium / discount of the current value vs the lookback mean", metricKey: m.key })}
          <th className="px-2 py-1 text-center" title="Trail: the lookback history with its mean and ±1σ band">Trail</th>
        </>
      )}
      {/* Tails family (the retired Distributions page's Returns basis) */}
      {showTails && (
        <>
          {Th({ col: "annVol", label: "Ann.σ", title: "Annualised σ of the series' daily log-returns over the lookback (daily sd × √252)", metricKey: m.key, sep: true })}
          {Th({ col: "skew", label: "Skew", title: "Skewness of the daily log-returns (population)", metricKey: m.key })}
          {Th({ col: "exKurt", label: "ExKurt", title: "Excess kurtosis of the daily log-returns (0 = normal)", metricKey: m.key })}
          {Th({ col: "var5", label: "VaR5", title: "5% historical VaR: the 5th-percentile daily log-return", metricKey: m.key })}
          {Th({ col: "cvar5", label: "CVaR5", title: "5% CVaR / expected shortfall: mean of the returns at or below VaR5", metricKey: m.key })}
        </>
      )}
      {indicatorMode ? (
        <>
          {Th({ col: "proForma", label: `@${indLabel}`, title: `Pro-forma value when ${indBasis === "price" ? "PRICE" : "the multiple"} reaches its ${indLabel}`, metricKey: m.key })}
          {Th({ col: "pfRich", label: "Rich% @ind", title: `Richness percentile at the ${indLabel} anchor`, metricKey: m.key })}
          {Th({ col: "seen", label: "→Mv", title: `Implied % ${indBasis === "price" ? "price " : ""}move to reach the ${indLabel}`, metricKey: m.key })}
        </>
      ) : criticalMode ? (
        <>
          {Th({ col: "proForma", label: "↓Supp", title: "Implied % move to the nearest SUPPORT level (downside room) detected on this metric's own history", metricKey: m.key })}
          {Th({ col: "pfRich", label: "↑Res", title: "Implied % move to the nearest RESISTANCE level (upside room) detected on this metric's own history", metricKey: m.key })}
          {Th({ col: "seen", label: "S↔R", title: "Reward:risk to the nearest levels = upside room to resistance ÷ downside room to support", metricKey: m.key })}
        </>
      ) : (
        <>
          {Th({ col: "proForma", label: `@${fmtMove(pctMove)}`, title: `Pro-forma value after a ${fmtMove(pctMove)} move (price move for valuation multiples)`, metricKey: m.key })}
          {Th({ col: "pfRich", label: "PF Rich%", title: "Pro-forma richness percentile (ATH = never been this rich)", metricKey: m.key })}
          {Th({ col: "seen", label: "Seen%", title: "% of history at least as rich as the pro-forma level (low = rare)", metricKey: m.key })}
        </>
      )}
      {/* Re-rate room */}
      {showRerate && (
        <>
          {Th({ col: "toMedian", label: "→Med", title: "Implied % move to re-rate to the historical median", metricKey: m.key, sep: true })}
          {Th({ col: "toRich", label: "↑Rich", title: "Implied % move to the rich end of history (p90) — upside room", metricKey: m.key })}
          {Th({ col: "toCheap", label: "↓Cheap", title: "Implied % move to the cheap end of history (p10) — downside risk", metricKey: m.key })}
          {Th({ col: "rr", label: "R:R", title: "Reward/risk = upside ÷ |downside|", metricKey: m.key })}
        </>
      )}
      {/* Residence */}
      {showResidence && (
        <>
          {Th({ col: "richPctTime", label: "≥90%", title: "% of history spent in the rich tail (≥90th richness)", metricKey: m.key, sep: true })}
          {Th({ col: "cheapPctTime", label: "≤10%", title: "% of history spent in the cheap tail (≤10th richness)", metricKey: m.key })}
          {Th({ col: "richCount", label: "Runs≥90", title: "Distinct visits to the rich tail (median run length)", metricKey: m.key })}
          {Th({ col: "cheapCount", label: "Runs≤10", title: "Distinct visits to the cheap tail (median run length)", metricKey: m.key })}
          {Th({ col: "fwdRich", label: `Fwd@90`, title: `Median ${hLabel} forward return when rich (≥90)`, metricKey: m.key })}
          {Th({ col: "fwdCheap", label: `Fwd@10`, title: `Median ${hLabel} forward return when cheap (≤10)`, metricKey: m.key })}
          {Th({ col: "edge", label: "Edge", title: "Rich-tail forward return minus unconditional baseline", metricKey: m.key })}
          <th className="px-2 py-1 text-left" title="Time spent per richness band (green = cheap, red = rich)">Occ.</th>
        </>
      )}
    </>
  );

  const openInCharts = (ticker: string) => {
    sendRerateToCharts(ticker, effSortMetric, lookbackDays, "Rerate Residence");
  };

  // CSV of the visible table: every shown (column × metric) through the same
  // getters the column filters use.
  const exportCsv = () => {
    const q = (s: string) => `"${String(s ?? "").replace(/"/g, '""')}"`;
    if (view === "peers" && peerData) {
      // Cross-section export (the retired Distributions page's peers CSV).
      const lines = [...peerData.scored].sort((a, b) => a.richZ - b.richZ)
        .map((s) => [s.ticker, s.value, s.z.toFixed(3), (s.pct * 100).toFixed(1), s.grouped ? "1" : "0"].join(","));
      const blob = new Blob([["Ticker,Value,PeerZ,PeerPct,GroupRelative", ...lines].join("\n")], { type: "text/csv" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url; a.download = `rerate_peers_${(distMetricKey || "ratio").replace(/[^a-zA-Z0-9_]/g, "_")}.csv`; a.click();
      URL.revokeObjectURL(url);
      return;
    }
    const numCols = filterColumns.filter((c) => c.key !== "ticker");
    const headers = [pairMode ? "Pair" : "Ticker", "Name", "Sector", "Subindustry", ...numCols.map((c) => c.label)];
    const lines = visible.map((r) => [
      r.meta.ticker, q(r.meta.name), q(r.meta.sector), q(r.meta.subindustry),
      ...numCols.map((c) => { const v = c.get(r); return typeof v === "number" && Number.isFinite(v) ? String(+v.toFixed(4)) : ""; }),
    ].join(","));
    const blob = new Blob([[headers.join(","), ...lines].join("\n")], { type: "text/csv" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `rerate_${effMetricKeys.join("_").replace(/[^a-zA-Z0-9_]/g, "_")}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const STICKY0 = "sticky left-0 bg-card z-10";
  const STICKY1 = "sticky left-7 bg-card z-10";
  const lowMark = <span className="text-[8px] align-super text-amber-400/70">*</span>;

  const renderMetricCells = (meta: TickerMetaLite, c: Cell | undefined, m: RerateMetric) => {
    if (!c) return (
      <>
        {Array.from({ length: colsPerMetric }).map((_, i) => (
          <td key={i} className={`px-2 py-1 text-right text-muted-foreground/40 ${i === 0 ? "border-l border-border/60" : ""}`}>—</td>
        ))}
      </>
    );
    const { rr, res } = c;
    const f = res?.fwd[horizon];
    const edge = f ? f.rich.median - f.base.median : NaN;
    const richLow = !f || f.rich.n < MIN_TAIL_N;
    const cheapLow = !f || f.cheap.n < MIN_TAIL_N;
    const rich = cellRich(c, m), pfRich = cellPfRich(c, m);
    // Indicator anchor is only meaningful when the pro-forma multiple itself is
    // defined — on a zero-touching scale (e.g. a yield with 0 readings) proForma
    // is NaN, so blank the whole @Ind/Rich%/→Mv trio rather than showing a move
    // next to a "—" multiple.
    const indOk = !!c.indAnchor && Number.isFinite(rr?.proForma);
    const onCell = () => setDetail({ meta, cell: c, metric: m });
    const cls = "px-2 py-1 text-right cursor-pointer";
    const vk = valKey(meta, m);
    return (
      <>
        <td onClick={onCell} className={`${cls} border-l border-border/60`}>{fmtVal(rr?.m0 ?? res?.m0, vk)}{vk && <PeriodChip period={periodLabelFor(fundPeriods, vk, null, null, meta.ticker)} className="ml-1" testId={`rerate-period-${meta.ticker}-${vk}`} />}</td>
        <td onClick={onCell} className={`${cls} ${richColor(rich)}`}>{fmtPct(rich)}</td>
        <td onClick={onCell} className={`${cls} text-muted-foreground`}>{fmtZ(rr?.nowZ)}</td>
        {showLevel && (
          <>
            <td onClick={onCell} className={`${cls} border-l border-border/60 text-muted-foreground`}>{fmtVal(rr?.stats.mean, vk)}</td>
            <td onClick={onCell} className={`${cls} text-muted-foreground/60`}>{fmtVal(rr?.stats.std, vk)}</td>
            <td onClick={onCell} className={`${cls} ${richColor(rr ? richOf(rr.nowPctile, m.lowIsCheap) : undefined)}`}>{rr ? `${fmtPct(rr.nowPctile)}%` : "—"}</td>
            <td onClick={onCell} className={`${cls} ${rr ? (m.lowIsCheap ? premOf(rr) < -10 : premOf(rr) > 10) ? "text-emerald-400" : (m.lowIsCheap ? premOf(rr) > 10 : premOf(rr) < -10) ? "text-red-400" : "text-muted-foreground" : ""}`}>{Number.isFinite(premOf(rr)) ? `${premOf(rr) > 0 ? "+" : ""}${premOf(rr).toFixed(1)}%` : "—"}</td>
            <td onClick={onCell} className="px-1 py-1 cursor-pointer"><HistorySparkline values={c.trailing?.filter(Number.isFinite) ?? []} mean={rr?.stats.mean ?? null} std={rr?.stats.std ?? null} current={rr?.m0 ?? null} /></td>
          </>
        )}
        {showTails && (() => {
          const t = tailsByKey.get(`${meta.ticker}|${m.key}`);
          const f2 = (v: number | undefined) => (v !== undefined && Number.isFinite(v) ? v.toFixed(2) : "—");
          return (
            <>
              <td onClick={onCell} className={`${cls} border-l border-border/60 text-muted-foreground`}>{t ? fmtRetPct(t.annVol) : "—"}</td>
              <td onClick={onCell} className={`${cls} text-muted-foreground`}>{f2(t?.skew)}</td>
              <td onClick={onCell} className={`${cls} text-muted-foreground`}>{f2(t?.exKurt)}</td>
              <td onClick={onCell} className={`${cls} text-red-400/80`}>{t ? fmtRetPct(t.var5) : "—"}</td>
              <td onClick={onCell} className={`${cls} text-red-400/80`}>{t ? fmtRetPct(t.cvar5) : "—"}</td>
            </>
          );
        })()}
        {indicatorMode ? (
          <>
            <td onClick={onCell} className={cls} title={indOk ? `${indLabel} @ ${fmtVal(c.indAnchor!.level, vk && (indBasis === "price" ? "close" : vk))} · ${fmtMove(c.indAnchor!.move)} away (${indBasis} basis)` : c.indAnchor ? `${indLabel} reached, but the multiple is undefined on this scale (history touches zero)` : `no ${indLabel} (insufficient history)`}>{indOk ? fmtVal(rr?.proForma, vk) : "—"}</td>
            <td onClick={onCell} className={`${cls} ${indOk ? richColor(pfRich) : ""}`}>{indOk ? fmtPct(pfRich) : "—"}</td>
            <td onClick={onCell} className={`${cls} ${indOk ? moveColor(c.indAnchor?.move) : ""}`}>{indOk ? fmtMove(c.indAnchor?.move) : "—"}</td>
          </>
        ) : criticalMode ? (
          <>
            <td onClick={onCell} className={`${cls} ${moveColor(rr?.critical?.support?.move)}`} title={critTitle(rr?.critical?.support, "Support", vk)}>{fmtMove(rr?.critical?.support?.move)}</td>
            <td onClick={onCell} className={`${cls} ${moveColor(rr?.critical?.resistance?.move)}`} title={critTitle(rr?.critical?.resistance, "Resistance", vk)}>{fmtMove(rr?.critical?.resistance?.move)}</td>
            <td onClick={onCell} className={`${cls} text-muted-foreground`}>{Number.isFinite(critRatio(rr)) ? critRatio(rr).toFixed(2) : "—"}</td>
          </>
        ) : (
          <>
            <td onClick={onCell} className={cls}>{fmtVal(rr?.proForma, vk)}</td>
            <td onClick={onCell} className={`${cls} ${richColor(pfRich)}`}>
              {fmtPct(pfRich)}{res?.proFormaUnprecedented && <span className="ml-1 text-[9px] text-red-400 font-bold">ATH</span>}
            </td>
            <td onClick={onCell} className={`${cls} text-muted-foreground`}>{fmtPct(res?.proFormaFreqRicher)}</td>
          </>
        )}
        {showRerate && (
          <>
            <td onClick={onCell} className={`${cls} border-l border-border/60 ${moveColor(rr?.toMedian)}`}>{fmtMove(rr?.toMedian)}</td>
            <td onClick={onCell} className={`${cls} ${moveColor(rr?.toRich)}`}>{fmtMove(rr?.toRich)}</td>
            <td onClick={onCell} className={`${cls} ${moveColor(rr?.toCheap)}`}>{fmtMove(rr?.toCheap)}</td>
            <td onClick={onCell} className={`${cls} text-muted-foreground`}>{Number.isFinite(rrOf(rr)) ? rrOf(rr).toFixed(2) : "—"}</td>
          </>
        )}
        {showResidence && (
          <>
            <td onClick={onCell} className={`${cls} border-l border-border/60 text-red-400/80`}>{fmtPct(res?.richPctTime)}</td>
            <td onClick={onCell} className={`${cls} text-emerald-400/80`}>{fmtPct(res?.cheapPctTime)}</td>
            <td onClick={onCell} className={`${cls} text-muted-foreground`}>
              {fmtNum(res?.richCount)}{res && Number.isFinite(res.richMedDur) ? <span className="text-muted-foreground/50"> ({fmtNum(res.richMedDur)}d)</span> : null}
            </td>
            <td onClick={onCell} className={`${cls} text-muted-foreground`}>
              {fmtNum(res?.cheapCount)}{res && Number.isFinite(res.cheapMedDur) ? <span className="text-muted-foreground/50"> ({fmtNum(res.cheapMedDur)}d)</span> : null}
            </td>
            <td onClick={onCell} className={`${cls} ${retColor(f?.rich.median)} ${richLow ? "opacity-40" : ""}`} title={f ? `n=${f.rich.n} days${richLow ? " — low sample" : ""}` : ""}>{fmtRet(f?.rich.median)}{richLow && f ? lowMark : null}</td>
            <td onClick={onCell} className={`${cls} ${retColor(f?.cheap.median)} ${cheapLow ? "opacity-40" : ""}`} title={f ? `n=${f.cheap.n} days${cheapLow ? " — low sample" : ""}` : ""}>{fmtRet(f?.cheap.median)}{cheapLow && f ? lowMark : null}</td>
            <td onClick={onCell} className={`${cls} ${retColor(edge)} ${richLow ? "opacity-40" : ""}`}>{fmtRet(edge)}{richLow && f ? lowMark : null}</td>
            <td onClick={onCell} className="px-2 py-1 cursor-pointer">{res ? <OccupancyBar residence={res.residence} /> : <span className="text-muted-foreground/40">—</span>}</td>
          </>
        )}
      </>
    );
  };

  const renderRow = (row: MultiRow) => {
    const isPairRow = !!(row.meta.legA && row.meta.legB);
    return (
    <tr key={row.meta.ticker} className="border-b border-border/40 hover:bg-muted/30" data-testid={isPairRow && !pairMode ? `rerate-pair-row-${row.meta.ticker.replace("/", "-")}` : `vrr-row-${row.meta.ticker}`} data-rich={JSON.stringify(Object.fromEntries(metrics.map((m) => [m.key, cellRich(row.byMetric[m.key], m)])))}>
      <td className={`px-1 py-1 text-center ${STICKY0}`}>
        <button type="button"
          onClick={() => isPairRow ? navigateToPairs(row.meta.legA!, row.meta.legB!) : openInCharts(row.meta.ticker)}
          title={isPairRow ? `Open ${row.meta.ticker} in Pairs` : `Chart ${row.meta.ticker} — ${effSortMetric} with percentile, z-score & reward:risk over time`}
          className="text-muted-foreground hover:text-foreground">
          <LineChart className="w-3.5 h-3.5" />
        </button>
      </td>
      <td className={isPairRow && !pairMode ? `px-2 py-1 text-left font-semibold whitespace-nowrap ${STICKY1} text-purple-300` : `px-2 py-1 text-left font-semibold whitespace-nowrap ${STICKY1}`}
        title={isPairRow && !pairMode ? `${row.meta.name} · A/B multiple ratio (fwd returns on the price ratio)` : `${row.meta.name} · ${row.meta.sector}`}>
        {row.meta.ticker}
        <OpenInChartsButton
          ticker={isPairRow ? `${row.meta.legA!.toUpperCase()}/${row.meta.legB!.toUpperCase()}` : row.meta.ticker}
          source="Rerate Residence" className="ml-1.5"
          testId={`vrr-open-charts-${isPairRow ? `${row.meta.legA!.toUpperCase()}/${row.meta.legB!.toUpperCase()}` : row.meta.ticker}`} />
      </td>
      {effMetricKeys.map((mk, i) => (
        <Fragment key={mk}>{renderMetricCells(row.meta, row.byMetric[mk], effMetrics[i])}</Fragment>
      ))}
    </tr>
    );
  };

  return (
    <div className="flex flex-col h-full overflow-hidden" data-testid="vrr-page">
      {/* Controls */}
      <div className="flex items-end gap-3 flex-wrap px-3 py-2 border-b border-border bg-card flex-shrink-0">
        <div>
          <div className="text-[10px] uppercase tracking-wider text-muted-foreground mb-0.5">Mode</div>
          <div className="flex rounded border border-border/40 overflow-hidden h-7">
            {(["single", "pairs"] as const).map((m) => (
              <button key={m} type="button" onClick={() => setPairMode(m === "pairs")}
                data-testid={`vrr-mode-${m}`}
                className={`px-2.5 text-xs font-medium ${(m === "pairs") === pairMode ? "bg-sky-500/20 text-sky-200" : "text-muted-foreground hover:bg-accent"}`}>
                {m === "single" ? "Single" : "Pairs"}
              </button>
            ))}
          </div>
        </div>
        {pairMode && (
          <div>
            <div className="text-[10px] uppercase tracking-wider text-muted-foreground mb-0.5">Ratio</div>
            <div className="flex rounded border border-border/40 overflow-hidden h-7">
              {(["price", "multiple"] as const).map((bss) => (
                <button key={bss} type="button" onClick={() => setPairBasis(bss)}
                  data-testid={`vrr-basis-${bss}`}
                  className={`px-2.5 text-xs font-medium ${pairBasis === bss ? "bg-sky-500/20 text-sky-200" : "text-muted-foreground hover:bg-accent"}`}>
                  {bss === "price" ? "Price" : "Metric"}
                </button>
              ))}
            </div>
          </div>
        )}
        <div className={pairMode && pairBasis === "price" ? "opacity-40 pointer-events-none" : ""}>
          <div className="text-[10px] uppercase tracking-wider text-muted-foreground mb-0.5">{pairMode ? "Metric (for ratio)" : "Metrics"}</div>
          <RerateMetricPicker selected={metricKeys} onChange={setMetrics} />
        </div>
        {!pairMode && (
          <div>
            <div className="text-[10px] uppercase tracking-wider text-muted-foreground mb-0.5">Pairs</div>
            <div className="flex items-center gap-1 flex-wrap min-h-7">
              <Input placeholder="Pair A/B" data-testid="rerate-pair-input" className="h-7 w-24 text-xs"
                title="Pin a relative-value pair row (e.g. WELL/VTR): each selected metric's A÷B multiple ratio runs through the same rerate/residence stats, with forward returns on the A/B price ratio."
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    addCustomPair((e.target as HTMLInputElement).value);
                    (e.target as HTMLInputElement).value = "";
                  }
                }} />
              {customPairs.map((p) => (
                <span key={p} className="flex items-center gap-0.5 px-1.5 py-0.5 rounded border border-purple-500/40 bg-purple-500/10 text-purple-300 text-[10px] font-mono" data-testid={`rerate-pair-chip-${p.replace("/", "-")}`}>
                  {p}
                  <button className="hover:text-foreground" onClick={() => setCustomPairs((prev) => prev.filter((x) => x !== p))} title="Remove pair">×</button>
                </span>
              ))}
            </div>
          </div>
        )}
        <div>
          <div className="text-[10px] uppercase tracking-wider text-muted-foreground mb-0.5">Columns</div>
          <div className="flex rounded border border-border/40 overflow-hidden h-7">
            <button type="button" onClick={() => toggleSection("level")} data-testid="vrr-cols-level"
              title="Own-history level: Mean / Std / Pctile / Prem% / Trail (the retired Valuation page)"
              className={`px-2.5 text-xs font-medium ${showLevel ? "bg-sky-500/20 text-sky-200" : "text-muted-foreground hover:bg-accent"}`}>
              Level
            </button>
            <button type="button" onClick={() => toggleSection("tails")} data-testid="vrr-cols-tails"
              title="Daily log-return shape over the lookback: Ann.σ / Skew / ExKurt / VaR5 / CVaR5 (the retired Distributions page's Returns basis)"
              className={`px-2.5 text-xs font-medium ${showTails ? "bg-sky-500/20 text-sky-200" : "text-muted-foreground hover:bg-accent"}`}>
              Tails
            </button>
            <button type="button" onClick={() => toggleSection("rerate")} data-testid="vrr-cols-rerate"
              title="Implied re-rate moves: →Med / ↑Rich / ↓Cheap / R:R"
              className={`px-2.5 text-xs font-medium ${showRerate ? "bg-sky-500/20 text-sky-200" : "text-muted-foreground hover:bg-accent"}`}>
              Re-rate
            </button>
            <button type="button" onClick={() => toggleSection("residence")} data-testid="vrr-cols-residence"
              title="Time-in-band occupancy, tail visits & forward returns"
              className={`px-2.5 text-xs font-medium ${showResidence ? "bg-sky-500/20 text-sky-200" : "text-muted-foreground hover:bg-accent"}`}>
              Residence
            </button>
          </div>
        </div>
        <div title="How to show the scope: the table, or the retired Distributions page's shape views of the sort metric (small multiples / overlay / box) and the cross-section (peers now).">
          <div className="text-[10px] uppercase tracking-wider text-muted-foreground mb-0.5">View</div>
          <div className="flex rounded border border-border/40 overflow-hidden h-7">
            {DIST_VIEWS.map((v) => (
              <button key={v.key} type="button" onClick={() => setView(v.key)} data-testid={`vrr-view-${v.key}`}
                className={`px-2 text-xs font-medium ${view === v.key ? "bg-amber-500/20 text-amber-200" : "text-muted-foreground hover:bg-accent"}`}>
                {v.label}
              </button>
            ))}
          </div>
        </div>
        {view !== "table" && (
          <div title="Level: the metric's own history. Returns: its daily log-returns over the lookback (+ tail-risk stats; positive-scale series only).">
            <div className="text-[10px] uppercase tracking-wider text-muted-foreground mb-0.5">Dist. basis</div>
            <div className="flex rounded border border-border/40 overflow-hidden h-7">
              {(["level", "returns"] as const).map((b) => (
                <button key={b} type="button" onClick={() => setDistBasis(b)} data-testid={`vrr-dist-basis-${b}`}
                  className={`px-2.5 text-xs font-medium ${distBasis === b ? "bg-amber-500/20 text-amber-200" : "text-muted-foreground hover:bg-accent"}`}>
                  {b === "level" ? "Level" : "Returns"}
                </button>
              ))}
            </div>
          </div>
        )}
        {view === "peers" && (
          <div title="z vs the whole scope, or vs each name's own sub-industry (net of the group move; groups < 4 fall back to All)">
            <div className="text-[10px] uppercase tracking-wider text-muted-foreground mb-0.5">Peer group</div>
            <div className="flex rounded border border-border/40 overflow-hidden h-7">
              {(["all", "subind"] as const).map((g) => (
                <button key={g} type="button" onClick={() => setPeerGroup(g)} data-testid={`vrr-peer-group-${g}`}
                  className={`px-2.5 text-xs font-medium ${peerGroup === g ? "bg-amber-500/20 text-amber-200" : "text-muted-foreground hover:bg-accent"}`}>
                  {g === "all" ? "All" : "Sub-ind"}
                </button>
              ))}
            </div>
          </div>
        )}
        {(view === "small" || view === "overlay" || view === "peers") && (
          <div>
            <div className="text-[10px] uppercase tracking-wider text-muted-foreground mb-0.5">Bins</div>
            <div className="flex items-center gap-1.5 h-7">
              <input type="range" min={10} max={80} step={1} value={bins} onChange={(e) => setBins(Number(e.target.value))} className="w-24" data-testid="vrr-bins" />
              <span className="font-mono text-xs w-6 text-right text-foreground/80">{bins}</span>
            </div>
          </div>
        )}
        <div title="Anchor the scenario on a fixed % move, or on the nearest critical levels (support/resistance, MAs, Fibonacci, 52wk high/low) detected on each metric's own history.">
          <div className="text-[10px] uppercase tracking-wider text-muted-foreground mb-0.5">Anchor</div>
          <div className="inline-flex h-7 rounded border border-border overflow-hidden">
            <button
              className={`px-2 text-xs ${!criticalMode ? "bg-primary text-primary-foreground" : "bg-transparent text-muted-foreground hover:text-foreground"}`}
              onClick={() => setLevelMode("percent")}
              data-testid="vrr-anchor-percent"
            >% Move</button>
            <button
              className={`px-2 text-xs ${criticalMode ? "bg-primary text-primary-foreground" : "bg-transparent text-muted-foreground hover:text-foreground"}`}
              onClick={() => setLevelMode("critical")}
              data-testid="vrr-anchor-critical"
            >Critical</button>
            <button
              className={`px-2 text-xs ${indicatorMode ? "bg-primary text-primary-foreground" : "bg-transparent text-muted-foreground hover:text-foreground"}`}
              onClick={() => setLevelMode("indicator")}
              data-testid="vrr-anchor-indicator"
            >Indicator</button>
          </div>
        </div>
        {levelMode === "percent" && (
          <div title="For valuation multiples this is a PRICE move (the metric re-rates with it). For any other metric, read it as a move in the metric itself.">
            <div className="text-[10px] uppercase tracking-wider text-muted-foreground mb-0.5">Move %</div>
            <Input type="number" value={pctMove} onChange={(e) => setPctMove(Number(e.target.value))} className="h-7 w-20 text-xs" step={5} data-testid="vrr-pctmove" />
          </div>
        )}
        {indicatorMode && (
          <>
            <div title="Which moving average to anchor on. The implied move is measured to the LATEST value of this MA.">
              <div className="text-[10px] uppercase tracking-wider text-muted-foreground mb-0.5">MA type</div>
              <Select value={indMaType} onValueChange={setIndMaType}>
                <SelectTrigger className="h-7 w-24 text-xs" data-testid="vrr-ind-matype"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {MA_TYPES.map((t) => (
                    <SelectItem key={t} value={t} className="text-xs">{t}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div title="Lookback period of the moving average (bars).">
              <div className="text-[10px] uppercase tracking-wider text-muted-foreground mb-0.5">Period</div>
              <div className="flex items-center gap-1">
                <Input type="number" value={indMaPeriod} onChange={(e) => setIndMaPeriod(Math.max(2, Number(e.target.value) || 0))} className="h-7 w-16 text-xs" step={10} data-testid="vrr-ind-period" />
                <div className="inline-flex h-7 rounded border border-border overflow-hidden">
                  {[20, 50, 100, 200].map((p) => (
                    <button key={p} onClick={() => setIndMaPeriod(p)} data-testid={`vrr-ind-period-${p}`}
                      className={`px-1.5 text-[11px] ${indMaPeriod === p ? "bg-primary text-primary-foreground" : "bg-transparent text-muted-foreground hover:text-foreground"}`}>{p}</button>
                  ))}
                </div>
              </div>
            </div>
            <div title="Price: the MA is computed on the price series and the move is the price gap to it (the metric re-rates with the price). Metric: the MA is computed on the metric's own history and the move is the implied price move that lands the metric on that level.">
              <div className="text-[10px] uppercase tracking-wider text-muted-foreground mb-0.5">On</div>
              <div className="inline-flex h-7 rounded border border-border overflow-hidden">
                <button onClick={() => setIndBasis("price")} data-testid="vrr-ind-basis-price"
                  className={`px-2 text-xs ${indBasis === "price" ? "bg-primary text-primary-foreground" : "bg-transparent text-muted-foreground hover:text-foreground"}`}>Price</button>
                <button onClick={() => setIndBasis("metric")} data-testid="vrr-ind-basis-metric"
                  className={`px-2 text-xs ${indBasis === "metric" ? "bg-primary text-primary-foreground" : "bg-transparent text-muted-foreground hover:text-foreground"}`}>Metric</button>
              </div>
            </div>
          </>
        )}
        <div>
          <div className="text-[10px] uppercase tracking-wider text-muted-foreground mb-0.5">Basis</div>
          <Select value={basis} onValueChange={(v) => setBasis(v as PctBasis)}>
            <SelectTrigger className="h-7 w-28 text-xs"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="trailing" className="text-xs">Trailing</SelectItem>
              <SelectItem value="expanding" className="text-xs">Expanding</SelectItem>
            </SelectContent>
          </Select>
        </div>
        <div className={basis === "trailing" ? "" : "opacity-40 pointer-events-none"}>
          <div className="text-[10px] uppercase tracking-wider text-muted-foreground mb-0.5">History</div>
          <div className="flex items-center gap-1">
            <Select value={LOOKBACKS.some((l) => l.days === lookbackDays) ? String(lookbackDays) : "custom"} onValueChange={(v) => { if (v === "custom") setLookbackDays(1000); else setLookbackDays(Number(v)); }}>
              <SelectTrigger className="h-7 w-20 text-xs" data-testid="vrr-lookback"><SelectValue>{lookbackLabel(lookbackDays)}</SelectValue></SelectTrigger>
              <SelectContent>
                {LOOKBACKS.map((l) => <SelectItem key={l.days} value={String(l.days)} className="text-xs">{l.label}</SelectItem>)}
                <SelectItem value="custom" className="text-xs">Custom…</SelectItem>
              </SelectContent>
            </Select>
            {!LOOKBACKS.some((l) => l.days === lookbackDays) && (
              <Input type="number" className="h-7 w-[70px] text-xs font-mono px-1.5" value={lookbackDays} min={20} max={10000} placeholder="days"
                onChange={(e) => { const n = parseInt(e.target.value); if (n >= 20) setLookbackDays(n); }} data-testid="vrr-lookback-days" />
            )}
          </div>
        </div>
        <div>
          <div className="text-[10px] uppercase tracking-wider text-muted-foreground mb-0.5">Fwd horizon</div>
          <Select value={String(horizon)} onValueChange={(v) => setHorizon(Number(v))}>
            <SelectTrigger className="h-7 w-20 text-xs"><SelectValue /></SelectTrigger>
            <SelectContent>
              {HORIZONS.map((h) => <SelectItem key={h.days} value={String(h.days)} className="text-xs">{h.label}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>
        <div>
          <div className="text-[10px] uppercase tracking-wider text-muted-foreground mb-0.5">Group by</div>
          <Select value={groupBy === "none" ? groupBy : visibleClassKey(groupBy)} onValueChange={(v) => setGroupBy(v as GroupLevel)}>
            <SelectTrigger className="h-7 w-36 text-xs"><SelectValue /></SelectTrigger>
            <SelectContent>
              {visibleLevelsOf(GROUP_LEVELS, "value").map((g) => <SelectItem key={g.value} value={g.value} className="text-xs">{g.label}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>
        <div>
          <Hinted id="shared-vrr-levels">
            <div className="text-[10px] uppercase tracking-wider text-muted-foreground mb-0.5">Classification</div>
          </Hinted>
          <ClassFilterRow
            filters={classFilters}
            onChange={setClassFilters}
            options={classChoices.options}
            counts={classChoices.counts}
            testIdPrefix="vrr"
            className="min-h-7"
          />
        </div>
        <div>
          <div className="text-[10px] uppercase tracking-wider text-muted-foreground mb-0.5">Geography</div>
          <div className="flex items-center gap-1.5 h-7">{geo.geoFilterUI}</div>
        </div>
        <div>
          <div className="text-[10px] uppercase tracking-wider text-muted-foreground mb-0.5">Basket</div>
          <BasketScopeSelect scope={basketScope} />
          <BasketLeftOutNote scope={basketScope} />
        </div>
        <div className="flex-1 min-w-[120px]">
          <div className="text-[10px] uppercase tracking-wider text-muted-foreground mb-0.5">Search</div>
          <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="ticker / name" className="h-7 text-xs max-w-[220px]" />
        </div>
        {grouped && grouped.length > 0 && (
          <div className="self-end">
            <button type="button"
              onClick={() => grpCollapse.toggleAll(grouped.map(([name]) => name))}
              className="h-7 px-2 rounded text-[10px] border border-border text-muted-foreground hover:text-foreground hover:bg-card/80"
              data-testid="vrr-collapse-all">
              {grpCollapse.allCollapsed(grouped.map(([name]) => name)) ? "Expand all" : "Collapse all"}
            </button>
          </div>
        )}
        <div className="text-[11px] text-muted-foreground ml-auto self-center">
          {visible.length} {pairMode ? "pairs" : "names"}
          {classNoMatch && <span className="text-amber-400/80" data-testid="vrr-class-no-match"> · no workbook name matches these filters</span>}
          {pairRunWaiting && (
            <span className="text-amber-400/80" data-testid="vrr-pairs-size-note">
              {" "}· {pairLegs.length} legs, {pairCount.toLocaleString()} pairs, may be slow{" "}
              <Hinted id="shared-vrr-pairs-run-anyway">
                <button type="button" onClick={() => setConfirmedLegKey(pairLegKey)} className="underline hover:text-amber-300" data-testid="vrr-pairs-run-anyway">Run anyway</button>
              </Hinted>
            </span>
          )}
        </div>
      </div>

      {/* Explainer */}
      <div className="px-3 py-1.5 text-[11px] text-muted-foreground border-b border-border flex items-start gap-1.5">
        <Info className="w-3 h-3 mt-0.5 flex-shrink-0" />
        <span>
          <b>Rich%</b> = richness vs the stock's own {basis === "trailing" ? `trailing ${lookbackLabel(lookbackDays)}` : "expanding"} history (100 = most expensive, 0 = cheapest; orientation-aware, so yields invert).
          {showLevel && <> <b>Mean / Std / Pctile / Prem%</b> = the lookback mean and σ, the raw percentile of today's value and its % premium to the mean; <b>Trail</b> = the history with the ±1σ band.</>}
          {showTails && <> <b>Ann.σ / Skew / ExKurt / VaR5 / CVaR5</b> = the shape of the series' daily log-returns over the lookback.</>}
          {view !== "table" && <> <b>View</b> = the {DIST_VIEWS.find((v) => v.key === view)?.label} of {distBasis === "returns" ? "daily log-returns" : "the level"} of {sortMetricDef?.label ?? "the sort metric"} for the rows in scope (filters + sort apply); click a name to chart it.</>}
          {" "}<b>@{fmtMove(pctMove)}</b> = pro-forma level after the move (a price move for valuation multiples), <b>Seen%</b> = how much of history was at least that rich (<b>ATH</b> = never).
          {showRerate && <> <b>→Med / ↑Rich / ↓Cheap</b> = implied % move to re-rate to that historical anchor — upside/downside room.</>}
          {showResidence && <> <b>≥90 / ≤10</b> = share of history in the rich/cheap tail; <b>Fwd@90 / Fwd@10</b> = median {hLabel} forward return from those tails; <b>Edge</b> = rich-tail return − baseline; <b>Occ.</b> = time per richness band. Dimmed (*) = fewer than {MIN_TAIL_N} tail days.</>}
          {" "}Click any cell for the full distribution detail.
          {pairMode && <em className="text-sky-300/80"> Pairs: each row is the A/B {pairBasis === "price" ? "price" : "metric"} ratio, judged against its own history.</em>}
        </span>
      </div>

      {/* Table */}
      {/* z-band quick filter (the retired Valuation page's chips) on the sort metric's z column */}
      <div className="flex-shrink-0 flex items-center gap-1.5 px-3 py-1 border-b border-border/50 flex-wrap" data-testid="vrr-zband">
        <span className="text-[10px] uppercase tracking-wider text-muted-foreground" title={`Show only rows whose ${sortMetricDef?.label ?? ""} z-score (vs own ${basis === "trailing" ? lookbackLabel(lookbackDays) : "expanding"} history) falls in this band`}>z band</span>
        <div className="flex rounded overflow-hidden border border-border/60 h-6">
          {Z_BANDS.map((b) => {
            const on = sameBand(zBand, b);
            return (
              <button key={b.key} type="button" onClick={() => setZBand({ zMin: b.zMin, zMax: b.zMax })}
                className={`px-1.5 text-[10px] font-medium transition-colors ${on ? "bg-primary text-primary-foreground" : "bg-muted/20 text-muted-foreground hover:bg-muted/40"}`}
                data-testid={`vrr-zband-${b.key}`}>{b.label}</button>
            );
          })}
        </div>
        <Input type="number" step={0.1} value={zBand.zMin ?? ""} placeholder="min" title="Minimum z (blank = open)" data-testid="vrr-zband-min"
          onChange={(e) => { const v = parseFloat(e.target.value); setZBand({ ...zBand, zMin: Number.isFinite(v) ? v : null }); }}
          className="h-6 w-[52px] text-[11px] font-mono px-1 text-center" />
        <span className="text-[10px] text-muted-foreground">to</span>
        <Input type="number" step={0.1} value={zBand.zMax ?? ""} placeholder="max" title="Maximum z (blank = open)" data-testid="vrr-zband-max"
          onChange={(e) => { const v = parseFloat(e.target.value); setZBand({ ...zBand, zMax: Number.isFinite(v) ? v : null }); }}
          className="h-6 w-[52px] text-[11px] font-mono px-1 text-center" />
        {zBandOn && <span className="text-[10px] text-primary font-mono" data-testid="vrr-zband-summary">{visible.length} of {baseRows.length}</span>}
        {zSummary && (
          <div className="flex items-center gap-2 ml-auto">
            {([
              { key: "cheap", label: "Cheap", count: zSummary.cheap, band: zSummary.cheapBand, cls: "bg-green-500/10 text-green-400" },
              { key: "fair", label: "Fair", count: zSummary.fair, band: { zMin: -1, zMax: 1 }, cls: "bg-muted text-muted-foreground" },
              { key: "rich", label: "Rich", count: zSummary.rich, band: zSummary.richBand, cls: "bg-red-500/10 text-red-400" },
            ] as const).map((c) => {
              const on = sameBand(zBand, c.band);
              return (
                <button key={c.key} type="button" onClick={() => setZBand(on ? { zMin: null, zMax: null } : { ...c.band })}
                  className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-mono transition-colors ${c.cls} ${on ? "ring-1 ring-current" : "hover:brightness-125"}`}
                  title={`${c.label}: ${zBandExpr(c.band) ?? ""} on ${sortMetricDef?.label ?? ""} z (orientation-aware) — click to show only these${on ? " (click again to clear)" : ""}`}
                  data-testid={`vrr-chip-${c.key}`}>{c.label}: {c.count}</button>
              );
            })}
            <span className="text-[10px] text-muted-foreground/60 font-mono" data-testid="vrr-median-z">Med z: {zSummary.medianZ.toFixed(2)}</span>
          </div>
        )}
      </div>
      <div className="flex-shrink-0 flex items-center gap-2 px-3 py-1 border-b border-border">
        <ColumnFilterBar cf={cf} shown={visible.length} total={baseRows.length} className="flex-1 min-w-0" />
        <button type="button" onClick={applyValuationTemplate} data-testid="vrr-template-valuation"
          title="The retired Valuation page as a view: one metric, Level columns only, trailing history, cheapest (lowest z) first"
          className="h-6 px-2 rounded text-[10px] border border-border text-muted-foreground hover:text-foreground hover:bg-card/80">
          Valuation view
        </button>
        <PagePresets storageKey="reit-viz:vrr:presets" label="Templates" testIdPrefix="vrr-presets" capture={() => serializeVrr()} apply={(c) => restoreVrr(c)} universe={() => pairLegs.map((t) => t.ticker)} pin={universePin} />
        <button type="button" onClick={exportCsv} data-testid="vrr-export"
          className="h-6 px-2 rounded text-[10px] border border-border text-muted-foreground hover:text-foreground hover:bg-card/80 inline-flex items-center gap-1">
          <Download className="w-3 h-3" /> CSV
        </button>
        {!pairMode && (
          <AlertMeButton
            screenId="val-rerate"
            route="/val-rerate"
            presetKey="page:val-rerate"
            getConfig={() => serializeVrr()}
            defaultName={`Re-Rate · ${metricKeys.join(", ").slice(0, 60)} · rich/cheap tails`}
            getSpec={() => {
              const names = baseRows.filter((r) => !r.meta.legA).map((r) => r.meta);
              if (names.length === 0) return { error: "Nothing in scope." };
              return {
                spec: { names, metricKeys, settings: rerateSettings, hi: 90, lo: 10 },
                summary: `Every night: recompute richness for ${names.length} names on ${metricKeys.join(", ")} and report names entering the rich (≥ 90) or cheap (≤ 10) tail of their own history.`,
              };
            }}
            testIdPrefix="vrr-alert"
          />
        )}
      </div>
      {universePin.state && (
        <div className="px-3 pt-1.5 flex-shrink-0">
          <UniversePinBanner pin={universePin} liveTickers={liveLegTickers} available={poolTickers} testIdPrefix="vrr-pin" />
        </div>
      )}
      {view !== "table" ? (
      <div className="flex-1 overflow-auto flex flex-col min-h-0" data-testid="vrr-dist-view">
        {isLoading && <div className="px-3 py-6 text-center text-muted-foreground text-xs">Computing re-rate + residence across the universe…</div>}
        {!isLoading && distResults.length === 0 && <div className="px-3 py-6 text-center text-muted-foreground text-xs">{distBasis === "returns" ? "No positive-scale series in scope for a returns distribution." : "No data for the selected metric / scope."}</div>}
        {!isLoading && distResults.length > 0 && distBasis === "level" && (
          <RegimeStrip scored={view === "peers" && peerData ? peerData.scored : distScored} label={view === "peers" ? `Breadth · vs peers${peerGroup === "subind" ? " (sub-ind)" : ""}` : "Breadth · vs own history"} />
        )}
        {!isLoading && distResults.length > 0 && (
          <div className="flex-1 min-h-0 overflow-auto">
            {view === "small" && <SmallMultiplesView results={distResults} metric={distMetricKey} onOpen={pairMode ? undefined : openInCharts} />}
            {view === "overlay" && <OverlayView results={distResults} hoverTicker={hoverTicker} setHoverTicker={setHoverTicker} metric={distMetricKey} lowIsCheap={distLowIsCheap} isReturn={distBasis === "returns"} onOpen={pairMode ? undefined : openInCharts} />}
            {view === "box" && <BoxView results={distResults} metric={distMetricKey} />}
            {view === "peers" && (peerData
              ? <PeerView peer={peerData} metric={distMetricKey} hoverTicker={hoverTicker} setHoverTicker={setHoverTicker} onOpen={pairMode ? undefined : openInCharts} />
              : <div className="px-3 py-6 text-center text-muted-foreground text-xs">Need at least 3 names for a cross-section.</div>)}
          </div>
        )}
      </div>
      ) : (
      <div className="flex-1 overflow-auto">
        <table className="min-w-full text-xs font-mono">
          <thead className="sticky top-0 bg-card z-10 text-[10px] uppercase tracking-wider text-muted-foreground border-b border-border">
            <tr>
              <th className={`px-1 py-1 w-7 ${STICKY0} z-20`} title="Open in Charts" rowSpan={2} />
              <th className={`px-2 py-1 text-left cursor-pointer hover:text-foreground select-none ${STICKY1} z-20`} onClick={() => toggleSort("ticker", null)} rowSpan={2}>
                <span className="inline-flex items-center gap-1">{pairMode ? "Pair" : "Ticker"} <SortIcon col="ticker" metricKey={null} /><ColumnFilterButton cf={cf} columnKey="ticker" rows={baseRows} /></span>
              </th>
              {effMetrics.map((m, i) => (
                <th key={m.key} colSpan={colsPerMetric} className={`px-2 py-1 text-center normal-case ${i > 0 ? "border-l border-border/60" : ""}`}>
                  <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-foreground/80">
                    {m.label}
                    {!pairMode && metricKeys.length > 1 && (
                      <button type="button" onClick={() => removeMetric(m.key)} title={`Remove ${m.label}`} className="opacity-40 hover:opacity-100 hover:text-red-400 leading-none">×</button>
                    )}
                  </span>
                </th>
              ))}
            </tr>
            <tr>
              {effMetrics.map((m) => <Fragment key={m.key}>{metricHeaderCells(m)}</Fragment>)}
            </tr>
          </thead>
          <tbody>
            {isLoading && <tr><td colSpan={totalCols} className="px-3 py-6 text-center text-muted-foreground">Computing re-rate + residence across the universe…</td></tr>}
            {!isLoading && visible.length === 0 && <tr><td colSpan={totalCols} className="px-3 py-6 text-center text-muted-foreground">No data for the selected metrics / universe.</td></tr>}
            {!isLoading && !grouped && visible.map(renderRow)}
            {!isLoading && grouped && grouped.map(([name, gr]) => (
              <Fragment key={name}>
                <tr className="bg-muted/40 border-y border-border cursor-pointer select-none hover:bg-muted/60"
                  onClick={() => grpCollapse.toggle(name)} data-testid={`vrr-grouprow-${name}`}>
                  <td colSpan={totalCols} className={`px-2 py-1 text-left text-[11px] font-semibold text-foreground/80 uppercase tracking-wider ${STICKY0}`}>
                    <span className="inline-block w-3">{grpCollapse.isCollapsed(name) ? "▸" : "▾"}</span>
                    {name}<span className="text-muted-foreground font-normal normal-case"> · {gr.length}</span>
                    {(() => {
                      const zs = gr.map((r) => r.byMetric[effSortMetric]?.rr?.nowZ).filter((z): z is number => typeof z === "number" && Number.isFinite(z));
                      const rs = gr.map((r) => cellRich(r.byMetric[effSortMetric], sortMetricDef)).filter((x) => Number.isFinite(x));
                      if (!zs.length) return null;
                      const avgZ = zs.reduce((a, b) => a + b, 0) / zs.length;
                      const avgR = rs.length ? rs.reduce((a, b) => a + b, 0) / rs.length : NaN;
                      return <span className="text-muted-foreground font-normal normal-case font-mono" data-testid={`vrr-group-avg-${name}`}> · avg z {fmtZ(avgZ)} · rich {fmtPct(avgR)}</span>;
                    })()}
                  </td>
                </tr>
                {!grpCollapse.isCollapsed(name) && gr.map(renderRow)}
              </Fragment>
            ))}
          </tbody>
        </table>
      </div>
      )}

      {/* Unified detail modal: level → re-rate room → occupancy → forward returns */}
      {detail && (() => {
        const { rr, res } = detail.cell;
        const m = detail.metric;
        const rich = cellRich(detail.cell, m), pfRich = cellPfRich(detail.cell, m);
        const vk = valKey(detail.meta, m);
        return (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" onClick={() => setDetail(null)}>
            <div className="bg-card border border-border rounded-lg shadow-xl max-w-2xl w-full max-h-[90vh] overflow-auto" onClick={(e) => e.stopPropagation()}>
              <div className="flex items-start justify-between px-4 py-3 border-b border-border">
                <div>
                  <div className="text-sm font-semibold">{detail.meta.ticker} <span className="text-muted-foreground font-normal">· {detail.meta.name}</span></div>
                  <div className="text-[11px] text-muted-foreground mt-0.5">
                    {m.label}{detail.meta.legA && !pairMode ? <span className="text-purple-300/80"> (A/B ratio · fwd = price ratio)</span> : null} · {basis === "trailing" ? `trailing ${lookbackLabel(lookbackDays)}` : "expanding history"}{res ? ` · ${res.n.toLocaleString()} obs` : ""}
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  {!pairMode && !detail.meta.legA && (
                    <button onClick={() => openInCharts(detail.meta.ticker)} className="text-[11px] px-2 py-1 rounded bg-muted hover:bg-muted/70 flex items-center gap-1" title="Open in Charts">
                      <LineChart className="w-3 h-3" /> Chart
                    </button>
                  )}
                  {!pairMode && detail.meta.legA && detail.meta.legB && (
                    <button onClick={() => navigateToPairs(detail.meta.legA!, detail.meta.legB!)} className="text-[11px] px-2 py-1 rounded bg-muted hover:bg-muted/70 flex items-center gap-1" title="Open in Pairs">
                      <LineChart className="w-3 h-3" /> Pairs
                    </button>
                  )}
                  {detail.meta.legA && detail.meta.legB && (
                    <button
                      onClick={() => setDetailCharts(true)}
                      className="text-[11px] px-2 py-1 rounded bg-muted hover:bg-muted/70 flex items-center gap-1"
                      title="In-page ratio + z charts with the full Charts-tab indicator suite"
                      data-testid="vrr-detail-charts-btn"
                    >
                      <LineChart className="w-3 h-3" /> Chart + Indicators
                    </button>
                  )}
                  <button onClick={() => setDetail(null)} className="text-muted-foreground hover:text-foreground"><X className="w-4 h-4" /></button>
                </div>
              </div>

              {/* Level + pro-forma */}
              <div className="grid grid-cols-4 gap-2 px-4 py-3 text-xs">
                <div><div className="text-[10px] uppercase text-muted-foreground">Now</div><div className="text-lg font-mono">{fmtVal(rr?.m0 ?? res?.m0, vk)}</div></div>
                <div><div className="text-[10px] uppercase text-muted-foreground">Richness</div><div className={`text-lg font-mono ${richColor(rich)}`}>{fmtPct(rich)}</div></div>
                <div><div className="text-[10px] uppercase text-muted-foreground">After {indicatorMode && detail.cell.indAnchor ? `@${detail.cell.indAnchor.label}` : fmtMove(pctMove)}</div><div className={`text-lg font-mono ${richColor(pfRich)}`}>{fmtPct(pfRich)}{res?.proFormaUnprecedented && <span className="ml-1 text-[10px] text-red-400 font-bold align-middle">ATH</span>}</div></div>
                <div><div className="text-[10px] uppercase text-muted-foreground">Seen this rich</div><div className="text-lg font-mono text-muted-foreground">{res ? <>{fmtPct(res.proFormaFreqRicher)}%<span className="text-[10px]"> of history</span></> : "—"}</div></div>
              </div>

              {/* Daily log-return tails (Distributions) */}
              {(() => {
                const rets = computeReturns((detail.cell.trailing ?? []).filter(Number.isFinite));
                if (rets.length < 5) return null;
                const t = computeTailStats(rets);
                return (
                  <div className="px-4 pb-3" data-testid="vrr-detail-tails">
                    <div className="text-[10px] uppercase text-muted-foreground mb-1">Daily log-return tails over the lookback ({rets.length} returns)</div>
                    <div className="grid grid-cols-5 gap-2 text-xs font-mono">
                      <div><div className="text-[10px] text-muted-foreground">Ann.σ</div><div>{fmtRetPct(t.annVol)}</div></div>
                      <div><div className="text-[10px] text-muted-foreground">Skew</div><div>{t.skew.toFixed(2)}</div></div>
                      <div><div className="text-[10px] text-muted-foreground">ExKurt</div><div>{t.exKurt.toFixed(2)}</div></div>
                      <div><div className="text-[10px] text-muted-foreground">VaR5</div><div className="text-red-400/80">{fmtRetPct(t.var5)}</div></div>
                      <div><div className="text-[10px] text-muted-foreground">CVaR5</div><div className="text-red-400/80">{fmtRetPct(t.cvar5)}</div></div>
                    </div>
                  </div>
                );
              })()}

              {/* Re-rate room */}
              {rr && (
                <div className="px-4 pb-3">
                  <div className="text-[10px] uppercase text-muted-foreground mb-1">Re-rate room (implied % move to historical anchors)</div>
                  <div className="grid grid-cols-4 gap-2 text-xs">
                    <div><div className="text-[10px] text-muted-foreground">→ Median ({fmtVal(rr.stats.median, vk)})</div><div className={`font-mono text-sm ${moveColor(rr.toMedian)}`}>{fmtMove(rr.toMedian)}</div></div>
                    <div><div className="text-[10px] text-muted-foreground">↑ Rich end ({fmtVal(m.lowIsCheap ? rr.stats.p90 : rr.stats.p10, vk)})</div><div className={`font-mono text-sm ${moveColor(rr.toRich)}`}>{fmtMove(rr.toRich)}</div></div>
                    <div><div className="text-[10px] text-muted-foreground">↓ Cheap end ({fmtVal(m.lowIsCheap ? rr.stats.p10 : rr.stats.p90, vk)})</div><div className={`font-mono text-sm ${moveColor(rr.toCheap)}`}>{fmtMove(rr.toCheap)}</div></div>
                    <div><div className="text-[10px] text-muted-foreground">Reward : Risk</div><div className="font-mono text-sm">{Number.isFinite(rrOf(rr)) ? rrOf(rr).toFixed(2) : "—"}</div></div>
                  </div>
                </div>
              )}

              {/* Indicator anchor (chosen MA of price or metric) */}
              {indicatorMode && detail.cell.indAnchor && (
                <div className="px-4 pb-3">
                  <div className="text-[10px] uppercase text-muted-foreground mb-1">Indicator anchor</div>
                  <div className="grid grid-cols-3 gap-2 text-xs">
                    <div>
                      <div className="text-[10px] text-muted-foreground">{detail.cell.indAnchor.label} ({indBasis})</div>
                      <div className="font-mono text-sm">{fmtVal(detail.cell.indAnchor.level, vk && (indBasis === "price" ? "close" : vk))}</div>
                    </div>
                    <div>
                      <div className="text-[10px] text-muted-foreground">Implied move to reach</div>
                      <div className={`font-mono text-sm ${moveColor(detail.cell.indAnchor.move)}`}>{fmtMove(detail.cell.indAnchor.move)}</div>
                    </div>
                    <div>
                      <div className="text-[10px] text-muted-foreground">Multiple there</div>
                      <div className="font-mono text-sm">{fmtVal(rr?.proForma, vk)}</div>
                    </div>
                  </div>
                </div>
              )}

              {/* Nearest critical levels (support / resistance on the metric's own history) */}
              {(detailCritical?.support || detailCritical?.resistance) && (
                <div className="px-4 pb-3">
                  <div className="text-[10px] uppercase text-muted-foreground mb-1">Nearest critical levels (implied % move to reach)</div>
                  <div className="grid grid-cols-3 gap-2 text-xs">
                    <div>
                      <div className="text-[10px] text-muted-foreground">↓ Support{detailCritical?.support ? ` · ${detailCritical.support.label}` : ""}</div>
                      {detailCritical?.support
                        ? <div className={`font-mono text-sm ${moveColor(detailCritical.support.move)}`}>{fmtMove(detailCritical.support.move)} <span className="text-[10px] text-muted-foreground">@ {fmtVal(detailCritical.support.price, vk)} · rich {fmtPct(detailCritical.support.rich)}%</span></div>
                        : <div className="font-mono text-sm text-muted-foreground">none below</div>}
                    </div>
                    <div>
                      <div className="text-[10px] text-muted-foreground">↑ Resistance{detailCritical?.resistance ? ` · ${detailCritical.resistance.label}` : ""}</div>
                      {detailCritical?.resistance
                        ? <div className={`font-mono text-sm ${moveColor(detailCritical.resistance.move)}`}>{fmtMove(detailCritical.resistance.move)} <span className="text-[10px] text-muted-foreground">@ {fmtVal(detailCritical.resistance.price, vk)} · rich {fmtPct(detailCritical.resistance.rich)}%</span></div>
                        : <div className="font-mono text-sm text-muted-foreground">none above</div>}
                    </div>
                    <div>
                      <div className="text-[10px] text-muted-foreground">Reward : Risk</div>
                      <div className="font-mono text-sm">{detailCritical?.support && detailCritical?.resistance && Math.abs(detailCritical.support.move) > 1e-6 ? (Math.abs(detailCritical.resistance.move) / Math.abs(detailCritical.support.move)).toFixed(2) : "—"}</div>
                    </div>
                  </div>
                </div>
              )}

              {/* Occupancy */}
              {res && (
                <div className="px-4 pb-3">
                  <div className="text-[10px] uppercase text-muted-foreground mb-1">Time spent by richness band</div>
                  <OccupancyBar residence={res.residence} wide />
                  <div className="flex justify-between text-[9px] text-muted-foreground mt-0.5"><span>cheap (0)</span><span>rich (100)</span></div>
                  <div className="text-[11px] text-muted-foreground mt-2">
                    Rich tail (≥90): <b className="text-red-400/90">{fmtPct(res.richPctTime)}%</b> of time over <b>{fmtNum(res.richCount)}</b> visits (median {fmtNum(res.richMedDur)}d).
                    {" "}Cheap tail (≤10): <b className="text-emerald-400/90">{fmtPct(res.cheapPctTime)}%</b> over <b>{fmtNum(res.cheapCount)}</b> visits (median {fmtNum(res.cheapMedDur)}d).
                  </div>
                </div>
              )}

              {/* Forward returns */}
              {res && (
                <div className="px-4 pb-4">
                  <div className="text-[10px] uppercase text-muted-foreground mb-1">Forward return by horizon (median · hit-rate · n days)</div>
                  <table className="w-full text-[11px] font-mono">
                    <thead className="text-[9px] uppercase text-muted-foreground border-b border-border">
                      <tr><th className="text-left py-1">Horizon</th><th className="text-right">Rich (≥90)</th><th className="text-right">Cheap (≤10)</th><th className="text-right">Baseline</th><th className="text-right">Edge (rich−base)</th></tr>
                    </thead>
                    <tbody>
                      {HORIZONS.map((h) => {
                        const f = res.fwd[h.days];
                        if (!f) return null;
                        const edge = f.rich.median - f.base.median;
                        const rLow = f.rich.n < MIN_TAIL_N, cLow = f.cheap.n < MIN_TAIL_N;
                        return (
                          <tr key={h.days} className="border-b border-border/30">
                            <td className="text-left py-1 text-muted-foreground">{h.label}</td>
                            <td className={`text-right ${retColor(f.rich.median)} ${rLow ? "opacity-40" : ""}`} title={rLow ? "low sample" : ""}>{fmtRet(f.rich.median)} · {fmtPct(f.rich.hitRate)}% · {f.rich.n}{rLow ? "*" : ""}</td>
                            <td className={`text-right ${retColor(f.cheap.median)} ${cLow ? "opacity-40" : ""}`} title={cLow ? "low sample" : ""}>{fmtRet(f.cheap.median)} · {fmtPct(f.cheap.hitRate)}% · {f.cheap.n}{cLow ? "*" : ""}</td>
                            <td className={`text-right ${retColor(f.base.median)}`}>{fmtRet(f.base.median)} · {f.base.n}</td>
                            <td className={`text-right ${retColor(edge)} ${rLow ? "opacity-40" : ""}`}>{fmtRet(edge)}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                  <div className="text-[10px] text-muted-foreground mt-1.5">Forward returns are price-only (the ratio's own in pairs mode) and use overlapping windows — read n as days, not independent samples.</div>
                </div>
              )}
            </div>
          </div>
        );
      })()}

      {/* Pair-row "Chart + Indicators" overlay (above the modal) — shared
          PairDetailCharts stack; z uses the table's reference frame. */}
      {detail && detailCharts && detail.meta.legA && detail.meta.legB && (
        <div className="fixed inset-0 z-[60] bg-background flex flex-col" data-testid="vrr-detail-charts">
          <div className="flex items-center gap-3 px-3 py-2 border-b border-border flex-shrink-0">
            <button
              className="flex items-center gap-1 px-2 py-1 rounded text-[11px] text-muted-foreground hover:text-foreground hover:bg-accent"
              onClick={() => setDetailCharts(false)}
              data-testid="vrr-detail-charts-back"
            >
              <ChevronLeft className="w-3 h-3" /> Back
            </button>
            <div className="text-sm font-bold font-mono text-purple-300">{detail.meta.legA} / {detail.meta.legB}</div>
            <span className="text-xs text-muted-foreground">
              {pairMode && pairBasis === "price" ? "Price ratio" : `${detail.metric.label} ratio`} · {basis === "trailing" ? `trailing ${lookbackLabel(lookbackDays)}` : "expanding history"}
            </span>
            <button
              onClick={() => navigateToPairs(detail.meta.legA!, detail.meta.legB!)}
              className="text-[11px] px-2 py-1 rounded bg-muted hover:bg-muted/70 flex items-center gap-1"
              title="Open in the Pairs deep-dive"
            >
              <LineChart className="w-3 h-3" /> Pairs
            </button>
            <div className="flex items-center gap-2 ml-auto font-mono text-[10px]">
              {detailDataEnds ? (
                <span className="border border-amber-500/30 rounded px-2 py-1 text-amber-400" title="The pair's last joint data point is too old to count as current; the charts keep the history." data-testid="vrr-detail-stale">
                  No current data · ends {detailDataEnds}
                </span>
              ) : detailChartData?.ratio.length ? (
                <span className="border border-border/30 rounded px-2 py-1">
                  <span className="text-muted-foreground">Now </span>
                  <span className="font-bold">{detailChartData.ratio[detailChartData.ratio.length - 1].value.toFixed(4)}</span>
                </span>
              ) : null}
              {detailChartData?.lastZ != null && !detailDataEnds && (
                <span className="border border-border/30 rounded px-2 py-1">
                  <span className="text-muted-foreground">z </span>
                  <span className={`font-bold ${detailChartData.lastZ >= 0 ? "text-red-400" : "text-emerald-400"}`}>
                    {detailChartData.lastZ.toFixed(2)}
                  </span>
                </span>
              )}
            </div>
          </div>
          {detailChartData ? (
            detailChartData.ratio.length >= 30 ? (
              <PairDetailCharts
                ratioSeries={detailChartData.ratio}
                zScoreSeries={detailChartData.z}
                ratioTitle={`${pairMode && pairBasis === "price" ? "Price" : detail.metric.label} ratio: ${detail.meta.legA} / ${detail.meta.legB} (${detailChartData.ratio.length} pts)`}
                zScoreTitle={`Z-Score (${basis === "expanding" ? "expanding history" : `rolling ${lookbackLabel(lookbackDays)} window`})`}
                indicatorsMap={detailIndicators}
                onChangeIndicatorsMap={setDetailIndicators}
              />
            ) : (
              <div className="flex items-center justify-center flex-1 text-muted-foreground text-sm">
                Insufficient overlapping history for this pair.
              </div>
            )
          ) : (
            <div className="flex items-center justify-center flex-1 text-muted-foreground text-sm">
              Loading…
            </div>
          )}
        </div>
      )}
    </div>
  );
}
