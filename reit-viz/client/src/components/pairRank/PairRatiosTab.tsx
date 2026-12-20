// "Ratios" tab of Pair Rank (docs/valuation-pairs-consolidation-plan.md X6): the former
// /pair-ratios page body, verbatim — every pair of the scope ranked by the log-ratio z of
// one metric, with lookback / threshold / sort / value + column filters / search / basket
// legs / sparklines / detail charts / Open in Pairs / Charts hand-off / CSV. The only change:
// the scope is Pair Rank's legs (its class filters, basket scope and leg edits) instead of
// this page's own universe + basket-scope control. Workspace keys and testids unchanged.
// (Body reconstructed from recovered-bundle/PairRatios-B1PiWPRS.js on 2026-06-11.)
import { useState, useRef, useEffect, useMemo, useCallback } from "react";
import { useWorkspaceState } from "@/lib/workspaceState";
import { useWorkspaceTab } from "@/lib/workspaceContext";
import { useRouterState } from "@/lib/navigateToPairs";
import { useLocation } from "wouter";
import { useQuery } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { ChevronLeft } from "lucide-react";
import { Select, SelectTrigger, SelectValue, SelectContent, SelectItem } from "@/components/ui/select";
import MetricPicker from "@/components/MetricPicker";
import { SlidersHorizontal, X } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Download, Loader2, ExternalLink, Maximize2 } from "lucide-react";
import { pairCountOf } from "@/lib/boundedRun";
import { batchGetMetricSeries, getMetricSeries } from "@/lib/dataService";
import { fetchWorkbookData } from "@/lib/fetchWorkbookData";
import { fetchGlobalDates } from "@/lib/fetchGlobalDates";
import { RATIO_FIELDS, legToDense, ratioZSeries, screenRatios, type RatioColumns, type RatioLegData, type RatioScreen } from "@/lib/pairRatios";
import { loadBars } from "@/lib/yahooBars";
import { createSweepPool } from "@/lib/sweepPool";
import { useUniverseSignature } from "@/lib/universeSignature";
import { useTableSort, SortHeader } from "@/lib/useTableSort";
import { useColumnFilters, type FilterColumn } from "@/lib/columnFilters";
import { ColumnFilterBar, ColumnFilterButton } from "@/components/ColumnFilter";
import { ColHead } from "@/components/ColHead";
import type { Hint } from "@/lib/hints/types";
import { PS, PSH } from "@/lib/columns/pairStats";
import GridProminenceToggle from "@/components/GridProminenceToggle";

import type { ActiveIndicators } from "@/components/ChartPane";
import { Star, Plus } from "lucide-react";
import { Popover, PopoverTrigger, PopoverContent } from "@/components/ui/popover";
import { useBaskets } from "@/lib/useBaskets";
import { listedBaskets, isAutoBasketId } from "@/lib/autoBaskets";
import { getBasketMetricSeries } from "@/lib/basketMetricSeries";
import { matchBasketsByName } from "@/lib/ratioLegSearch";
import { PairDetailCharts } from "@/components/pairs/PairDetailCharts";
import { useResolvedTheme } from "@/lib/theme";
import { chartTheme, guardLine } from "@/lib/chartTheme";
import { ValuationAsOfChip, ValuationRowMark } from "@/components/ValuationAsOf";
import { asOfCsvCols, useValuationAsOf } from "@/lib/valuationAsOf";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------
// Main-table columns: header, hover and filter label in one place (pair-stat
// wording from lib/columns/pairStats). Keys match the header sort keys; 30d/90d
// Chg are already stored in percent units. The CSV keeps its own headers.
interface RatioColCtx { lb: string; lbLong: string; local: boolean }
function ratioColumns(ctx: RatioColCtx): Array<FilterColumn<RatioPair> & { hint: Hint }> {
  return [
    { key: "pair", type: "text", label: "Pair (A/B)", hint: { does: "Leg A / leg B. Click a row to open the ratio on Charts; the expand button opens the detail charts." }, get: (p) => pairLabel(p) },
    { key: "ratio", type: "num", label: ctx.local ? `${PS.ratioNow} (local ccy)` : PS.ratioNow, hint: ctx.local ? { ...PSH.ratioNow(), note: "Some legs are price-only names in their own currency, so the ratio is in local units." } : PSH.ratioNow(), get: (p) => p.currentRatio },
    { key: "zscore", type: "num", label: PS.z("logRatio", ctx.lb), hint: { ...PSH.z("logRatio", ctx.lbLong), note: "The Avg ratio / Ratio std dev columns are the plain ratio's, so they won't reproduce this z exactly." }, get: (p) => p.zScore },
    { key: "mean", type: "num", label: PS.avgRatio(ctx.lb), hint: PSH.avgRatio(ctx.lbLong), get: (p) => p.mean },
    { key: "std", type: "num", label: PS.ratioSd(ctx.lb), hint: PSH.ratioSd(ctx.lbLong), get: (p) => p.std },
    { key: "chg30", type: "num", label: "Ratio chg %, 30 trading days", hint: { does: "% change of the ratio A ÷ B over the last 30 bars (trading days, not calendar days).", note: "Uses the pair's own history, whatever the lookback. Blank when the pair has 30 or fewer joint prints." }, get: (p) => p.pctChange30d },
    { key: "chg90", type: "num", label: "Ratio chg %, 90 trading days", hint: { does: "% change of the ratio A ÷ B over the last 90 bars (trading days, not calendar days).", note: "Uses the pair's own history, so it is filled on the 60d lookback too. Blank when the pair has 90 or fewer joint prints." }, get: (p) => p.pctChange90d },
  ];
}

interface RatioPair {
  /** Leg keys: a ticker or "BASKET:<id>" (what data lookups / hand-offs use). */
  tickerA: string;
  tickerB: string;
  /** Display names (basket legs show the basket's name). */
  labelA?: string;
  labelB?: string;
  currentRatio: number;
  zScore: number;
  mean: number;
  std: number;
  /** null = the pair has 30 / 90 or fewer usable joint prints (shown blank). */
  pctChange30d: number | null;
  pctChange90d: number | null;
}

const nanToNull = (v: number): number | null => (v === v ? v : null);
const fmtChg = (v: number | null) => (v == null ? "—" : `${v >= 0 ? "+" : ""}${v.toFixed(1)}%`);
// DOM text as classes: dark keeps the original 500 hues; light uses 800 so the text
// still reads ≥ 4.5:1 on the red/green z-tinted rows (zScoreBgColor).
const chgCls = (v: number | null) =>
  v == null || v === 0 ? "text-slate-400" : v > 0 ? "text-green-800 dark:text-green-500" : "text-red-800 dark:text-red-400";

/** "A/B" as shown to the user — basket legs by name. */
function pairLabel(p: RatioPair): string {
  return `${p.labelA ?? p.tickerA}/${p.labelB ?? p.tickerB}`;
}

interface ValueFilter {
  min: string;
  max: string;
}

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------
// Curated base (with friendly labels); unioned at runtime with the loaded
// universe's metrics. METRIC_LABELS resolves a value to its display label.
const METRIC_OPTIONS_BASE = [
  { value: "close", label: "Stock Price" },
  { value: "P/FFO FY2", label: "P/FFO FY2" },
  { value: "P/AFFO FY2", label: "P/AFFO FY2" },
  { value: "P/FFO LTM", label: "P/FFO LTM" },
  { value: "P/E FY2", label: "P/E FY2" },
  { value: "EV/EBITDA FY2", label: "EV/EBITDA FY2" },
  { value: "Dividend Yield", label: "Div Yield" },
  { value: "FFO Yield FY2", label: "FFO Yield FY2" },
  { value: "AFFO Yield FY2", label: "AFFO Yield FY2" },
  { value: "FFO FY2", label: "FFO FY2" },
  { value: "AFFO FY2", label: "AFFO FY2" },
  { value: "Enterprise Value", label: "Enterprise Value" },
];
const METRIC_LABELS: Record<string, string> = Object.fromEntries(
  METRIC_OPTIONS_BASE.map((o) => [o.value, o.label]),
);

const LOOKBACK_OPTIONS = [
  { value: "60", label: "60d" },
  { value: "120", label: "120d" },
  { value: "252", label: "1Y" },
  { value: "504", label: "2Y" },
  { value: "all", label: "All" },
];

const Z_THRESHOLDS = [1, 1.5, 2, 2.5, 3];

// ---------------------------------------------------------------------------
// Color helpers
// ---------------------------------------------------------------------------
function zScoreColor(z: number): string {
  const abs = Math.abs(z);
  return abs >= 2.5
    ? z > 0 ? "#ef4444" : "#22c55e"
    : abs >= 2
    ? z > 0 ? "#f97316" : "#4ade80"
    : abs >= 1.5
    ? z > 0 ? "#fbbf24" : "#6ee7b7"
    : "#94a3b8";
}

/** zScoreColor for DOM text, as classes: dark = the same hues as zScoreColor; light =
 *  800 shades where the row carries a z tint (|z| ≥ 2), remapped 700/800 elsewhere.
 *  Canvas keeps zScoreColor (through guardLine). */
function zScoreTextCls(z: number): string {
  const abs = Math.abs(z);
  return abs >= 2.5
    ? z > 0 ? "text-red-800 dark:text-red-400" : "text-green-800 dark:text-green-500"
    : abs >= 2
    ? z > 0 ? "text-orange-800 dark:text-orange-500" : "text-green-800 dark:text-green-400"
    : abs >= 1.5
    ? z > 0 ? "text-amber-400" : "text-emerald-300"
    : "text-slate-400";
}

function zScoreBgColor(z: number): string {
  const abs = Math.abs(z);
  return abs >= 2.5
    ? z > 0 ? "rgba(239,68,68,0.12)" : "rgba(34,197,94,0.12)"
    : abs >= 2
    ? z > 0 ? "rgba(249,115,22,0.08)" : "rgba(74,222,128,0.08)"
    : "transparent";
}

// ---------------------------------------------------------------------------
// Mini sparkline canvas for table rows
// ---------------------------------------------------------------------------
const SPARK_WIDTH = 160;
const SPARK_HEIGHT = 28;
const SPARK_SAMPLES = 100;

function downsample<T>(arr: T[], n: number) {
  if (arr.length <= n) return arr;
  const step = (arr.length - 1) / (n - 1);
  const result = [];
  for (let i = 0; i < n; i++) result.push(arr[Math.round(i * step)]);
  return result;
}

function PairSparkline({ pair, getZ }: { pair: RatioPair; /** Built when the row is on screen. */ getZ: (pair: RatioPair) => number[] }) {
  const zSeries = useMemo(() => getZ(pair), [getZ, pair]);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const theme = useResolvedTheme();

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || zSeries.length === 0) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const t = chartTheme(theme);

    const dpr = window.devicePixelRatio || 1;
    const w = SPARK_WIDTH;
    const h = SPARK_HEIGHT;
    canvas.width = w * dpr;
    canvas.height = h * dpr;
    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, w, h);

    const samples = downsample(zSeries.map((value) => ({ value })), SPARK_SAMPLES);
    const maxAbs = Math.max(3, ...samples.map((p) => Math.abs(p.value)));
    const pad = 2;
    const plotW = w - pad * 2;
    const plotH = h - pad * 2;
    const midY = pad + plotH / 2;
    const yPlus2 = midY - (2 / maxAbs) * (plotH / 2);
    const yMinus2 = midY + (2 / maxAbs) * (plotH / 2);

    ctx.fillStyle = "rgba(239,68,68,0.06)";
    ctx.fillRect(pad, pad, plotW, yPlus2 - pad);
    ctx.fillStyle = "rgba(34,197,94,0.06)";
    ctx.fillRect(pad, yMinus2, plotW, h - pad - yMinus2);

    ctx.strokeStyle = t.ink(0.1);
    ctx.lineWidth = 0.5;
    ctx.beginPath();
    ctx.moveTo(pad, midY);
    ctx.lineTo(w - pad, midY);
    ctx.stroke();

    ctx.strokeStyle = t.ink(0.08);
    ctx.setLineDash([2, 2]);
    ctx.beginPath();
    ctx.moveTo(pad, yPlus2);
    ctx.lineTo(w - pad, yPlus2);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(pad, yMinus2);
    ctx.lineTo(w - pad, yMinus2);
    ctx.stroke();
    ctx.setLineDash([]);

    ctx.strokeStyle = guardLine("#0ea5e9", theme);
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let i = 0; i < samples.length; i++) {
      const x = pad + (i / (samples.length - 1)) * plotW;
      const y = midY - (samples[i].value / maxAbs) * (plotH / 2);
      i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y);
    }
    ctx.stroke();

    const lastY = midY - (samples[samples.length - 1].value / maxAbs) * (plotH / 2);
    ctx.beginPath();
    ctx.arc(w - pad, lastY, 2, 0, Math.PI * 2);
    ctx.fillStyle = guardLine(zScoreColor(pair.zScore), theme);
    ctx.fill();
  }, [pair, zSeries, theme]);

  return (
    <canvas
      ref={canvasRef}
      style={{ width: SPARK_WIDTH, height: SPARK_HEIGHT }}
      className="block"
    />
  );
}

// ---------------------------------------------------------------------------
// Main PairRatios page
// ---------------------------------------------------------------------------
/** Past this many non-workbook legs they load in bulk. */
const BULK_LEGS = 50;

/** A bulk leg holds typed points; the detail chart reads tuples. */
function tupleData(d: any, metric: string): any {
  const leg = d?.[metric];
  if (!leg || Array.isArray(leg)) return d;
  return { [metric]: Array.from(leg.i as Int32Array, (idx, k) => [idx, (leg.v as Float64Array)[k]]) };
}

export function PairRatiosTab({ legs, priceOnly = 0 }: { legs: string[]; /** Legs with Yahoo prices only, in their own currency. */ priceOnly?: number }) {
  const [metric, setMetric] = useState("close");
  const [lookback, setLookback] = useState("252");
  const [zThreshold, setZThreshold] = useState(2);
  const [sortBy, setSortBy] = useState("zscore");
  const headerSort = useTableSort<RatioPair>("", "desc", "desc", "pairratios"); // click-to-sort headers; "" = defer to sortBy dropdown
  const lbLabel = LOOKBACK_OPTIONS.find((o) => o.value === lookback)?.label ?? lookback;
  const ratioCols = useMemo(() => ratioColumns({
    lb: lookback === "all" ? "all history" : lbLabel,
    lbLong: lookback === "all" ? "the full history" : `the last ${lbLabel === "1Y" ? "year" : lbLabel === "2Y" ? "2 years" : lbLabel.replace(/d$/, " trading days")}`,
    local: priceOnly > 0,
  }), [lookback, lbLabel, priceOnly]);
  const rc = useMemo(() => Object.fromEntries(ratioCols.map((c) => [c.key, c])), [ratioCols]);
  const cf = useColumnFilters(ratioCols, { persistKey: "pair-ratios" });
  const [showZScore, setShowZScore] = useState(true);
  const [selectedPair, setSelectedPair] = useState<RatioPair | null>(null);
  const [filterMode, setFilterMode] = useState("all");
  const [page, setPage] = useState(0);
  const [searchQuery, setSearchQuery] = useState("");
  // Baskets added as ratio legs: each in-scope ticker ÷ basket, plus basket ÷
  // basket among the chosen ones (basket series = lib/basketMetricSeries, the
  // same numbers the Charts tab plots for a basket).
  const [basketLegIds, setBasketLegIds] = useState<string[]>([]);
  const [basketPairsOnly, setBasketPairsOnly] = useState(false);
  const [basketLegFilter, setBasketLegFilter] = useState("");
  const [loadProgress, setLoadProgress] = useState<{ done: number; total: number } | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);

  const emptyFilter = (): ValueFilter => ({ min: "", max: "" });
  const [vfZScore, setVfZScore] = useState<ValueFilter>(emptyFilter());
  const [vfRatio, setVfRatio] = useState<ValueFilter>(emptyFilter());
  const [vfChg30, setVfChg30] = useState<ValueFilter>(emptyFilter());
  const [vfChg90, setVfChg90] = useState<ValueFilter>(emptyFilter());
  const [vfMean, setVfMean] = useState<ValueFilter>(emptyFilter());
  const [vfStd, setVfStd] = useState<ValueFilter>(emptyFilter());

  const hasActiveValueFilters = [vfZScore, vfRatio, vfChg30, vfChg90, vfMean, vfStd].some(
    (f) => f.min.trim() !== "" || f.max.trim() !== ""
  );

  const clearValueFilters = () => {
    setVfZScore(emptyFilter());
    setVfRatio(emptyFilter());
    setVfChg30(emptyFilter());
    setVfChg90(emptyFilter());
    setVfMean(emptyFilter());
    setVfStd(emptyFilter());
  };

  const metricLabel = useCallback((v: string) => METRIC_LABELS[v] ?? v, []);

  // Detail-view indicator selections (per chart id: pr-ratio / pr-z) — lifted
  // here so they persist in the workspace like the Compare tab's.
  const [detailIndicatorsMap, setDetailIndicatorsMap] = useState<Record<string, ActiveIndicators>>({});

  const getState = useCallback(
    () => ({
      metric,
      lookback,
      zThreshold,
      sortBy,
      showZScore,
      filterMode,
      searchQuery,
      vfZScore,
      vfRatio,
      vfChg30,
      vfChg90,
      vfMean,
      vfStd,
      detailIndicators: detailIndicatorsMap,
      colFilters: cf.filters,
      basketLegIds,
      basketPairsOnly,
    }),
    [metric, lookback, zThreshold, sortBy, showZScore, filterMode, searchQuery, vfZScore, vfRatio, vfChg30, vfChg90, vfMean, vfStd, detailIndicatorsMap, cf.filters, basketLegIds, basketPairsOnly]
  );

  const restoreState = useCallback((saved: any) => {
    if (saved?.metric) setMetric(saved.metric);
    if (saved?.lookback) setLookback(saved.lookback);
    if (saved?.zThreshold) setZThreshold(saved.zThreshold);
    if (saved?.sortBy) setSortBy(saved.sortBy);
    if (saved?.showZScore !== undefined) setShowZScore(saved.showZScore);
    if (saved?.filterMode) setFilterMode(saved.filterMode);
    if (saved?.searchQuery !== undefined) setSearchQuery(saved.searchQuery);
    if (saved?.vfZScore) setVfZScore(saved.vfZScore);
    if (saved?.vfRatio) setVfRatio(saved.vfRatio);
    if (saved?.vfChg30) setVfChg30(saved.vfChg30);
    if (saved?.vfChg90) setVfChg90(saved.vfChg90);
    if (saved?.vfMean) setVfMean(saved.vfMean);
    if (saved?.vfStd) setVfStd(saved.vfStd);
    if (saved?.detailIndicators) setDetailIndicatorsMap(saved.detailIndicators);
    if (saved?.colFilters !== undefined) cf.setAll(saved.colFilters);
    if (Array.isArray(saved?.basketLegIds)) setBasketLegIds(saved.basketLegIds.filter((x: unknown) => typeof x === "string"));
    if (typeof saved?.basketPairsOnly === "boolean") setBasketPairsOnly(saved.basketPairsOnly);
  }, [cf.setAll]);

  const universeSig = useUniverseSignature();
  useWorkspaceState("pair-ratios", getState, restoreState, {
    universeSig,
    resultFields: ["searchQuery"],
  });

  const VALID_RATIO_METRICS = new Set([
    "close","P/E LTM","P/E FY2","P/S LTM","P/S FY2","EV/EBITDA LTM","EV/EBITDA FY2",
    "P/FFO LTM","P/FFO FY2","P/AFFO LTM","P/AFFO FY2",
    "FFO Yield LTM","FFO Yield FY2","AFFO Yield LTM","AFFO Yield FY2","Dividend Yield",
    "FFO FY1","FFO FY2","AFFO FY1","AFFO FY2","EPS FY1","EPS FY2","EBITDA FY1",
    "EBITDA FY2","FY1 FFO Growth","FY2 FFO Growth","FY1 AFFO Growth","FY2 AFFO Growth",
    "FY1 EPS Growth","FY2 EPS Growth",
  ]);

  const routerState = useRouterState();
  const [, navigate] = useLocation();

  const navigateToPairsDetail = useCallback(
    (tickerA: string, tickerB: string, m: string) => {
      const resolvedMetric = VALID_RATIO_METRICS.has(m) ? m : "close";
      const cached = routerState.getCachedState("pairs") || {};
      routerState.pushState("pairs", {
        ...cached,
        tickerA,
        tickerB,
        metricA: resolvedMetric,
        metricB: resolvedMetric,
      });
      navigate("/pairs");
    },
    [routerState, navigate]
  );

  // Clicking a pair row jumps to the Charts tab with the A/B ratio loaded —
  // stash the pair in sessionStorage (mirrors the Re-Rating → Charts hand-off)
  // and let Dashboard drain it on mount.
  const openPairOnCharts = useCallback(
    (tickerA: string, tickerB: string, m: string) => {
      try {
        sessionStorage.setItem(
          "reit-viz:pair-to-charts",
          JSON.stringify({ tickerA, tickerB, metric: m }),
        );
      } catch {}
      navigate("/");
    },
    [navigate]
  );

  // Saved-workspace snapshot: the tab settings above + header click-sort
  // (selectedPair carries full series — left out; the scope is Pair Rank's).
  const serializeWorkspace = useCallback(() => ({
    ...getState(),
    headerSortKey: headerSort.sortKey,
    headerSortDir: headerSort.sortDir,
  }), [getState, headerSort.sortKey, headerSort.sortDir]);
  const restoreWorkspace = useCallback((state: any) => {
    if (!state || typeof state !== "object") return;
    restoreState(state);
    if (typeof state.headerSortKey === "string") {
      headerSort.setSort(state.headerSortKey, state.headerSortDir === "asc" ? "asc" : "desc");
    }
  }, [restoreState, headerSort.setSort]);
  useWorkspaceTab("pair-ratios", serializeWorkspace, restoreWorkspace);
  // Pair Rank's legs (universe ∩ basket scope ∩ class filters, + added − removed; uncapped).
  const tickerList = useMemo(
    () => legs.filter((t) => t !== "TEST" && t !== "TST2").slice().sort(),
    [legs]
  );

  const { baskets } = useBaskets();
  // Picker list: your baskets first, then auto baskets (duplicate BICS levels hidden).
  const legOptions = useMemo(
    () => listedBaskets(baskets).sort((x, y) => Number(isAutoBasketId(x.id)) - Number(isAutoBasketId(y.id)) || x.name.localeCompare(y.name)),
    [baskets]
  );
  // Chosen baskets that still exist (a deleted basket just drops out).
  const legBaskets = useMemo(
    () => basketLegIds.map((id) => baskets.find((b) => b.id === id)).filter((b): b is NonNullable<typeof b> => !!b && b.tickers.length > 0),
    [basketLegIds, baskets]
  );
  const legKeys = useMemo(() => legBaskets.map((b) => `BASKET:${b.id}`), [legBaskets]);
  // Basket contents/weighting are part of the data key so editing a basket refetches.
  const legSig = useMemo(() => legBaskets.map((b) => `${b.id}:${b.weighting}:${b.tickers.join("|")}`).join(","), [legBaskets]);
  const labelOf = useMemo(() => {
    const names = new Map(legBaskets.map((b) => [`BASKET:${b.id}`, b.name]));
    return (k: string) => names.get(k) ?? k;
  }, [legBaskets]);
  const toggleBasketLeg = (id: string) =>
    setBasketLegIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));

  const { data: globalDates } = useQuery<string[]>({
    queryKey: ["global-dates"],
    queryFn: fetchGlobalDates,
  });

  // Only the selected metric is read (computePairRatios / detail chart use
  // data[metric]) — one /api/batch-series request for every ticker instead of
  // each ticker's full record (73 downloads, ~26 s). Per-ticker only if the
  // batch endpoint is unavailable.
  const { data: workbookData, isLoading: isLoadingWorkbook, isPlaceholderData: refreshingLegs } = useQuery<Map<string, any>>({
    queryKey: ["pair-ratio-data", tickerList.join(","), metric, legSig],
    // Adding/removing a basket leg keeps the current table up (and the legs
    // popover open) while the new legs load; a metric change still shows the
    // loading state rather than another metric's numbers.
    placeholderData: (prev, prevQuery) => (prevQuery?.queryKey[2] === metric ? prev : undefined),
    queryFn: async () => {
      // Basket legs: dated series -> the same [dateIndex, value] pairs the
      // batch endpoint returns, keyed "BASKET:<id>".
      const addBasketLegs = async (m: Map<string, any>) => {
        if (!legBaskets.length) return m;
        const dates = await fetchGlobalDates();
        const idx = new Map(dates.map((d, i) => [d, i]));
        await Promise.all(legBaskets.map(async (b) => {
          const series = await getBasketMetricSeries(b, metric).catch(() => []);
          const pairs: [number, number][] = [];
          for (const p of series) { const i = idx.get(p.time); if (i !== undefined) pairs.push([i, p.value]); }
          if (pairs.length) m.set(`BASKET:${b.id}`, { [metric]: pairs });
        }));
        return m;
      };
      const batch = await batchGetMetricSeries([metric]);
      if (batch) {
        const m = new Map<string, any>();
        const misses: string[] = [];
        for (const t of tickerList) { const pairs = batch[t]?.[metric]; if (pairs?.length) m.set(t, { [metric]: pairs }); else misses.push(t); }
        // Legs the workbook doesn't hold load onto the same date axis: a big group
        // in bulk and typed, a few typed names one by one as before.
        if (misses.length > BULK_LEGS && metric === "close") {
          const dates = await fetchGlobalDates();
          const at = new Map(dates.map((d, i) => [d, i]));
          const byId = new Map(misses.map((t) => [t.toUpperCase(), t]));
          await loadBars(misses, {
            fields: ["closes"],
            onChunk: (rows, done, total) => {
              setLoadProgress({ done, total });
              for (const [sym, row] of Object.entries(rows)) {
                const t = byId.get(sym.toUpperCase());
                if (!t || !row.closes) continue;
                const i = new Int32Array(row.dates.length), v = new Float64Array(row.dates.length);
                let k = 0;
                for (let q = 0; q < row.dates.length; q++) {
                  const gi = at.get(row.dates[q]);
                  if (gi !== undefined && Number.isFinite(row.closes[q])) { i[k] = gi; v[k] = row.closes[q]; k++; }
                }
                if (k) m.set(t, { [metric]: { i: i.subarray(0, k), v: v.subarray(0, k) } });
              }
            },
          });
          setLoadProgress(null);
        } else if (misses.length) {
          const dates = await fetchGlobalDates();
          const at = new Map(dates.map((d, i) => [d, i]));
          let next = 0;
          await Promise.all(Array.from({ length: 8 }, async () => {
            while (next < misses.length) {
              const t = misses[next++];
              const series = await getMetricSeries(t, metric, { slim: true }).catch(() => []);
              const pairs: [number, number][] = [];
              for (const p of series) { const i = at.get(p.time); if (i !== undefined && Number.isFinite(p.value)) pairs.push([i, p.value]); }
              if (pairs.length) m.set(t, { [metric]: pairs });
            }
          }));
        }
        return addBasketLegs(m);
      }
      const map = new Map<string, any>();
      const batchSize = 20;
      for (let i = 0; i < tickerList.length; i += batchSize) {
        const batch = tickerList.slice(i, i + batchSize);
        await Promise.all(
          batch.map(async (ticker: string) => {
            try {
              const data = await fetchWorkbookData(ticker);
              if (data) map.set(ticker, data);
            } catch {}
          })
        );
      }
      return addBasketLegs(map);
    },
    enabled: tickerList.length >= 2,
  });

  // Every pair runs on a worker: rows stay numbers only, and the table draws a page.
  const [allPairs, setAllPairs] = useState<RatioPair[]>([]);
  const [ratioBusy, setRatioBusy] = useState(false);
  useEffect(() => {
    if (!workbookData || workbookData.size < 2 || !globalDates || globalDates.length === 0) { setAllPairs([]); return; }
    let live = true;
    const T = globalDates.length;
    const named = [...tickerList, ...legKeys].filter((t) => workbookData.get(t)?.[metric]?.length !== 0 && workbookData.get(t)?.[metric]);
    const legs: string[] = [], series: Float64Array[] = [];
    for (const t of named) {
      const dense = legToDense(workbookData.get(t)![metric] as RatioLegData, T);
      if (dense.some((v) => v === v)) { legs.push(t); series.push(dense); }
    }
    const screen: RatioScreen = { legs, series, datesLen: T, metric, lookback, mustInclude: basketPairsOnly && legKeys.length ? legKeys : undefined };
    const pool = createSweepPool(() => new Worker(new URL("../../workers/pairRatios.worker.ts", import.meta.url), { type: "module" }), 1);
    setRatioBusy(true);
    void pool.run<RatioColumns>({ type: "ratios", screen }, async () => screenRatios(screen)).then((c) => {
      if (!live || !c) return;
      const rows: RatioPair[] = new Array(c.count);
      for (let k = 0; k < c.count; k++) {
        const o = k * RATIO_FIELDS, tickerA = legs[c.a[k]], tickerB = legs[c.b[k]];
        rows[k] = { tickerA, tickerB, currentRatio: c.vals[o], zScore: c.vals[o + 1], mean: c.vals[o + 2], std: c.vals[o + 3], pctChange30d: nanToNull(c.vals[o + 4]), pctChange90d: nanToNull(c.vals[o + 5]), ...(legKeys.length ? { labelA: labelOf(tickerA), labelB: labelOf(tickerB) } : {}) };
      }
      setAllPairs(rows);
    }).finally(() => { if (live) setRatioBusy(false); pool.terminate(); });
    return () => { live = false; pool.terminate(); };
  }, [tickerList, legKeys, basketPairsOnly, labelOf, workbookData, globalDates, metric, lookback]);

  const zSeriesOf = useCallback((pair: RatioPair) => {
    const T = globalDates?.length ?? 0;
    const a = workbookData?.get(pair.tickerA)?.[metric], b = workbookData?.get(pair.tickerB)?.[metric];
    return a && b && T ? ratioZSeries(legToDense(a, T), legToDense(b, T), T, lookback) : [];
  }, [workbookData, globalDates, metric, lookback]);

  const filteredPairs = useMemo(() => {
    let list = [...allPairs];
    if (filterMode === "extreme") {
      list = list.filter((p) => Math.abs(p.zScore) >= zThreshold);
    }

    const applyFilter = (
      arr: RatioPair[],
      vf: ValueFilter,
      getter: (p: RatioPair) => number | null
    ) => {
      const min = vf.min.trim() !== "" ? parseFloat(vf.min) : null;
      const max = vf.max.trim() !== "" ? parseFloat(vf.max) : null;
      if (min === null && max === null) return arr;
      return arr.filter((p) => {
        const val = getter(p);
        // A blank value can't satisfy a range (null would coerce to 0).
        if (val == null) return !((min !== null && !isNaN(min)) || (max !== null && !isNaN(max)));
        return !(
          (min !== null && !isNaN(min) && val < min) ||
          (max !== null && !isNaN(max) && val > max)
        );
      });
    };

    list = applyFilter(list, vfZScore, (p) => p.zScore);
    list = applyFilter(list, vfRatio, (p) => p.currentRatio);
    list = applyFilter(list, vfChg30, (p) => p.pctChange30d);
    list = applyFilter(list, vfChg90, (p) => p.pctChange90d);
    list = applyFilter(list, vfMean, (p) => p.mean);
    list = applyFilter(list, vfStd, (p) => p.std);

    switch (sortBy) {
      case "zscore":
        list.sort((a, b) => Math.abs(b.zScore) - Math.abs(a.zScore));
        break;
      case "name":
        list.sort((a, b) => pairLabel(a).localeCompare(pairLabel(b)));
        break;
      case "change30":
        list.sort((a, b) => (b.pctChange30d == null ? -1 : Math.abs(b.pctChange30d)) - (a.pctChange30d == null ? -1 : Math.abs(a.pctChange30d)));
        break;
      case "change90":
        list.sort((a, b) => (b.pctChange90d == null ? -1 : Math.abs(b.pctChange90d)) - (a.pctChange90d == null ? -1 : Math.abs(a.pctChange90d)));
        break;
    }
    return list;
  }, [allPairs, filterMode, sortBy, zThreshold, vfZScore, vfRatio, vfChg30, vfChg90, vfMean, vfStd]);

  const searchFilteredPairs = useMemo(() => {
    if (!searchQuery.trim()) return filteredPairs;
    // "A/B" splits on the slash only (basket names contain spaces — "WELL/health
    // care"); without a slash, whitespace/commas separate the two legs.
    const q = searchQuery.trim().toUpperCase();
    const parts = (q.includes("/") ? q.split("/") : q.split(/[\s,]+/)).map((x) => x.trim()).filter(Boolean);
    if (parts.length === 0) return filteredPairs;
    const legA = (p: RatioPair) => (p.labelA ?? p.tickerA).toUpperCase();
    const legB = (p: RatioPair) => (p.labelB ?? p.tickerB).toUpperCase();
    if (parts.length === 1) {
      return filteredPairs.filter(
        (p) => legA(p).includes(parts[0]) || legB(p).includes(parts[0])
      );
    }
    return filteredPairs.filter(
      (p) =>
        (legA(p).includes(parts[0]) && legB(p).includes(parts[1])) ||
        (legA(p).includes(parts[1]) && legB(p).includes(parts[0]))
    );
  }, [filteredPairs, searchQuery]);
  // Per-column header filters, applied after every page-level filter, before sort/paging.
  const colFilteredPairs = useMemo(() => cf.apply(searchFilteredPairs), [cf.apply, searchFilteredPairs]);

  useEffect(() => {
    setPage(0);
  }, [filterMode, sortBy, headerSort.sortKey, headerSort.sortDir, metric, lookback, zThreshold, searchQuery, vfZScore, vfRatio, vfChg30, vfChg90, vfMean, vfStd, cf.filters]);

  // Header click-sort applied to the FULL filtered list before paging; "" keeps
  // the dropdown (sortBy) order until a column header is clicked.
  const headerSortedPairs = headerSort.apply(colFilteredPairs, (p, key) => {
    switch (key) {
      case "pair": return pairLabel(p);
      case "ratio": return p.currentRatio;
      case "zscore": return p.zScore;
      case "mean": return p.mean;
      case "std": return p.std;
      case "chg30": return p.pctChange30d;
      case "chg90": return p.pctChange90d;
      default: return null;
    }
  });

  const totalPages = Math.max(1, Math.ceil(headerSortedPairs.length / 100));
  const pagedPairs = useMemo(
    () => headerSortedPairs.slice(page * 100, (page + 1) * 100),
    [headerSortedPairs, page]
  );

  const extremeCount = useMemo(
    () => allPairs.filter((p) => Math.abs(p.zScore) >= zThreshold).length,
    [allPairs, zThreshold]
  );

  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (
        e.key === "/" &&
        !e.ctrlKey &&
        !e.metaKey &&
        document.activeElement?.tagName !== "INPUT"
      ) {
        e.preventDefault();
        searchRef.current?.focus();
      }
      if (e.key === "Escape" && document.activeElement === searchRef.current) {
        setSearchQuery("");
        searchRef.current?.blur();
      }
    };
    document.addEventListener("keydown", handler);
    return () => document.removeEventListener("keydown", handler);
  }, []);

  const asOfData = useValuationAsOf();
  const handleExportCsv = useCallback(() => {
    const asOfCols = asOfCsvCols(asOfData, [metric]);
    const header = ["Pair,Current Ratio,Z-Score (log ratio),Mean (ratio),Std Dev (ratio),30d Chg%,90d Chg%", ...asOfCols.headers].join(",");
    const rows = cf.apply(filteredPairs).map(
      (p) =>
        `"${pairLabel(p)}",${p.currentRatio.toFixed(4)},${p.zScore.toFixed(3)},${p.mean.toFixed(4)},${p.std.toFixed(4)},${p.pctChange30d == null ? "" : p.pctChange30d.toFixed(2)},${p.pctChange90d == null ? "" : p.pctChange90d.toFixed(2)}${asOfCols.row(`${p.tickerA}/${p.tickerB}`).map((d) => `,${d}`).join("")}`
    );
    const csv = [header, ...rows].join("\n");
    const blob = new Blob([csv], { type: "text/csv" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `pair_ratios_${metric}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }, [filteredPairs, metric, cf.apply]);

  const detailChartData = useMemo(() => {
    if (!selectedPair || !workbookData || !globalDates) return null;
    const dataA = tupleData(workbookData.get(selectedPair.tickerA), metric);
    const dataB = tupleData(workbookData.get(selectedPair.tickerB), metric);
    if (!dataA || !dataB) return null;

    const seriesA: [number, number][] = dataA[metric] || [];
    const seriesB: [number, number][] = dataB[metric] || [];

    const mapA = new Map<number, number>();
    for (const [idx, val] of seriesA) {
      if (val != null && isFinite(val) && val !== 0) mapA.set(idx, val);
    }
    const mapB = new Map<number, number>();
    for (const [idx, val] of seriesB) {
      if (val != null && isFinite(val) && val !== 0) mapB.set(idx, val);
    }

    const sharedIndices: number[] = [];
    for (const [idx] of mapA) if (mapB.has(idx)) sharedIndices.push(idx);
    sharedIndices.sort((a, b) => a - b);

    const ratioSeries: { time: string; value: number }[] = [];
    for (const idx of sharedIndices) {
      if (idx >= globalDates.length) continue;
      const a = mapA.get(idx)!;
      const b = mapB.get(idx)!;
      if (!(a > 0) || !(b > 0)) continue;
      const ratio = a / b;
      if (isFinite(ratio) && !isNaN(ratio)) {
        ratioSeries.push({ time: globalDates[idx], value: ratio });
      }
    }
    if (ratioSeries.length === 0) return null;

    // Rolling log-z over the page's lookback window — same methodology as the
    // table/sparkline (computePairRatios: z of log-ratio vs window mean/σ), so
    // the chart's last value matches the row's Z chip. Warm-up bars are
    // whitespace to keep both charts on one time axis for synced pan/zoom.
    const logVals = ratioSeries.map((p) => Math.log(p.value));
    const n = logVals.length;
    const win = lookback === "all" ? n : Math.min(parseInt(lookback), n);
    const prefix = new Float64Array(n + 1);
    const prefixSq = new Float64Array(n + 1);
    for (let i = 0; i < n; i++) {
      prefix[i + 1] = prefix[i] + logVals[i];
      prefixSq[i + 1] = prefixSq[i] + logVals[i] * logVals[i];
    }
    const zScoreSeries: { time: string; value: number | null }[] = ratioSeries.map((p, i) => {
      if (i < win - 1) return { time: p.time, value: null };
      const sum = prefix[i + 1] - prefix[i + 1 - win];
      const sumSq = prefixSq[i + 1] - prefixSq[i + 1 - win];
      const winMean = sum / win;
      const winStd = Math.sqrt(Math.max(0, sumSq / win - winMean * winMean));
      return { time: p.time, value: winStd === 0 ? 0 : (logVals[i] - winMean) / winStd };
    });

    return { fullRatio: ratioSeries, fullZ: zScoreSeries };
  }, [selectedPair, workbookData, globalDates, metric, lookback]);

  // Legacy min/max filters: same wording as the table headers.
  const valueFilterDefs = [
    { label: rc.zscore.label, vf: vfZScore, set: setVfZScore },
    { label: rc.ratio.label, vf: vfRatio, set: setVfRatio },
    { label: rc.chg30.label, vf: vfChg30, set: setVfChg30 },
    { label: rc.chg90.label, vf: vfChg90, set: setVfChg90 },
    { label: rc.mean.label, vf: vfMean, set: setVfMean },
    { label: rc.std.label, vf: vfStd, set: setVfStd },
  ];

  // ---- Detail view ----
  if (selectedPair) {
    return (
      <div className="flex h-full bg-background" data-testid="pair-ratios-page">
        <div className="flex-1 flex flex-col overflow-hidden">
          <div className="flex items-center gap-3 px-4 py-2 border-b border-border bg-card/50">
            <Button
              variant="ghost"
              size="sm"
              className="h-7 text-xs gap-1"
              onClick={() => setSelectedPair(null)}
              data-testid="pair-detail-back"
            >
              <ChevronLeft className="w-3 h-3" /> Back
            </Button>
            <div className="text-sm font-bold font-mono">
              {selectedPair.labelA ?? selectedPair.tickerA} / {selectedPair.labelB ?? selectedPair.tickerB}
            </div>
            <div className="text-[11px] text-muted-foreground">
              Metric: {metricLabel(metric)}
            </div>
            <Button
              variant="outline"
              size="sm"
              className="h-7 text-[11px] gap-1"
              title={`Open ${pairLabel(selectedPair)} in the Pairs deep-dive (13 charts: prices, log ratio, OLS residual Z, rolling β, beta-adj spread, etc.)`}
              onClick={() => navigateToPairsDetail(selectedPair.tickerA, selectedPair.tickerB, metric)}
              data-testid="open-in-pairs"
            >
              <ExternalLink className="w-3 h-3" /> Open in Pairs
            </Button>
            <div className="flex items-center gap-2 ml-auto">
              <div className="border border-border/30 rounded px-2 py-1 text-[10px]">
                <span className="text-muted-foreground">{priceOnly > 0 ? "Ratio (local currency): " : "Ratio: "}</span>
                <span className="font-mono font-bold">{selectedPair.currentRatio.toFixed(4)}</span>
              </div>
              <div className="border border-border/30 rounded px-2 py-1 text-[10px]">
                <span className="text-muted-foreground">
                  {rc.zscore.label}:{" "}
                </span>
                <span
                  className={`font-mono font-bold ${zScoreTextCls(selectedPair.zScore)}`}
                >
                  {selectedPair.zScore.toFixed(3)}
                </span>
              </div>
              <div className="border border-border/30 rounded px-2 py-1 text-[10px]">
                <span className="text-muted-foreground">μ: </span>
                <span className="font-mono">{selectedPair.mean.toFixed(4)}</span>
              </div>
              <div className="border border-border/30 rounded px-2 py-1 text-[10px]">
                <span className="text-muted-foreground">σ: </span>
                <span className="font-mono">{selectedPair.std.toFixed(4)}</span>
              </div>
              {detailChartData && (
                <div className="border border-border/30 rounded px-2 py-1 text-[10px]">
                  <span className="text-muted-foreground">Pts: </span>
                  <span className="font-mono">{detailChartData.fullRatio.length}</span>
                </div>
              )}
              <GridProminenceToggle />
            </div>
          </div>
          {detailChartData ? (
            <PairDetailCharts
              legs={{ a: selectedPair.tickerA, b: selectedPair.tickerB }}
              ratioSeries={detailChartData.fullRatio}
              zScoreSeries={detailChartData.fullZ}
              indicatorsMap={detailIndicatorsMap}
              onChangeIndicatorsMap={setDetailIndicatorsMap}
              ratioTitle={`Ratio: ${pairLabel(selectedPair)} — ${metricLabel(metric)} (${detailChartData.fullRatio.length} pts)`}
              zScoreTitle={`Z-Score (±2σ bands — ${lookback === "all" ? "full-history" : `rolling ${LOOKBACK_OPTIONS.find((o) => o.value === lookback)?.label}`} log-z, matches table)`}
            />
          ) : (
            <div className="flex items-center justify-center h-full text-muted-foreground text-sm">
              Loading chart data...
            </div>
          )}
        </div>
      </div>
    );
  }

  // ---- List view ----
  return (
    <div className="flex h-full bg-background" data-testid="pair-ratios-page">
      {/* Sidebar */}
      <div className="w-[240px] border-r border-border bg-card flex flex-col flex-shrink-0 overflow-y-auto">
        <div className="px-3 py-2 border-b border-border">
          <div className="text-xs font-bold tracking-tight">Pair Ratios</div>
          <div className="text-[10px] text-muted-foreground mt-0.5" data-testid="ratio-scope-count">
            {tickerList.length} legs · Pair Rank scope
          </div>
          {priceOnly > 0 && (
            <div className="text-[10px] leading-snug text-sky-300 mt-1" data-testid="ratio-local-currency">
              Local-currency closes, no FX. Across two currencies the ratio's level means little; read the z-score and % changes.
            </div>
          )}
        </div>
        <div className="p-3 space-y-3 flex-1">
          {/* Metric */}
          <div className="space-y-1">
            <div className="text-[10px] uppercase font-semibold text-muted-foreground tracking-wider">
              Ratio Metric
            </div>
            <MetricPicker value={metric} onChange={setMetric} testId="ratio-metric" labelOf={metricLabel} triggerClassName="h-7 text-[11px] w-full" />
            <ValuationAsOfChip metrics={[metric]} tickers={tickerList} className="max-w-full whitespace-normal" testId="ratio-asof-chip" />
          </div>
          {/* Lookback */}
          <div className="space-y-1">
            <div className="text-[10px] uppercase font-semibold text-muted-foreground tracking-wider">
              Lookback
            </div>
            <Select value={lookback} onValueChange={setLookback}>
              <SelectTrigger className="h-7 text-[11px]" data-testid="ratio-lookback">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {LOOKBACK_OPTIONS.map((o) => (
                  <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          {/* Z-Score Threshold */}
          <div className="space-y-1">
            <div className="text-[10px] uppercase font-semibold text-muted-foreground tracking-wider">
              Z-Score Threshold
            </div>
            <Select
              value={String(zThreshold)}
              onValueChange={(v) => setZThreshold(parseFloat(v))}
            >
              <SelectTrigger className="h-7 text-[11px]" data-testid="ratio-z-thresh">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {Z_THRESHOLDS.map((t) => (
                  <SelectItem key={t} value={String(t)}>±{t}σ</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          {/* Sort By */}
          <div className="space-y-1">
            <div className="text-[10px] uppercase font-semibold text-muted-foreground tracking-wider">
              Sort By
            </div>
            <Select
              value={sortBy}
              onValueChange={(v) => {
                setSortBy(v);
                // A header click-sort overrides the dropdown (and persists);
                // picking a Sort By must clear it or the dropdown looks dead.
                headerSort.setSort("", "desc");
              }}
            >
              <SelectTrigger className="h-7 text-[11px]" data-testid="ratio-sort">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="zscore">|Z-Score| (extreme first)</SelectItem>
                <SelectItem value="name">Name (A-Z)</SelectItem>
                <SelectItem value="change30">|30d Change|</SelectItem>
                <SelectItem value="change90">|90d Change|</SelectItem>
              </SelectContent>
            </Select>
          </div>
          {/* Show: All / Extreme */}
          <div className="space-y-1">
            <div className="text-[10px] uppercase font-semibold text-muted-foreground tracking-wider">
              Show
            </div>
            <div className="flex gap-1">
              <Button
                variant={filterMode === "all" ? "default" : "secondary"}
                size="sm"
                className="flex-1 h-6 text-[10px]"
                onClick={() => setFilterMode("all")}
              >
                All ({allPairs.length})
              </Button>
              <Button
                variant={filterMode === "extreme" ? "default" : "secondary"}
                size="sm"
                className="flex-1 h-6 text-[10px]"
                onClick={() => setFilterMode("extreme")}
              >
                Extreme ({extremeCount})
              </Button>
            </div>
          </div>
          {/* Value Filters */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <div className="text-[10px] uppercase font-semibold text-muted-foreground tracking-wider flex items-center gap-1">
                <SlidersHorizontal className="w-3 h-3" /> Value Filters
              </div>
              {hasActiveValueFilters && (
                <button
                  onClick={clearValueFilters}
                  className="text-[9px] text-muted-foreground hover:text-foreground flex items-center gap-0.5 transition-colors"
                  title="Clear all value filters"
                >
                  <X className="w-2.5 h-2.5" /> Reset
                </button>
              )}
            </div>
            {valueFilterDefs.map(({ label, vf, set }) => (
              <div key={label} className="flex items-center gap-1">
                <span
                  className="text-[9px] text-muted-foreground w-[52px] flex-shrink-0 truncate"
                  title={label}
                >
                  {label}
                </span>
                <Input
                  type="text"
                  inputMode="decimal"
                  placeholder="Min"
                  value={vf.min}
                  onChange={(e) => set({ ...vf, min: e.target.value })}
                  className="h-5 text-[10px] font-mono px-1.5 flex-1 min-w-0"
                />
                <Input
                  type="text"
                  inputMode="decimal"
                  placeholder="Max"
                  value={vf.max}
                  onChange={(e) => set({ ...vf, max: e.target.value })}
                  className="h-5 text-[10px] font-mono px-1.5 flex-1 min-w-0"
                />
              </div>
            ))}
            {hasActiveValueFilters && (
              <div className="text-[9px] text-muted-foreground">
                {filteredPairs.length.toLocaleString()} pairs match filters
              </div>
            )}
          </div>
          {/* Summary */}
          <div className="border border-border/30 rounded p-2 bg-card/30 space-y-1">
            <div className="text-[10px] uppercase font-semibold text-muted-foreground tracking-wider">
              Summary
            </div>
            <div className="text-[11px] font-mono space-y-0.5">
              <div>
                Total pairs: <span className="font-bold">{allPairs.length}</span>
              </div>
              <div>
                Above +{zThreshold}σ:{" "}
                <span className="font-bold text-red-400">
                  {allPairs.filter((p) => p.zScore >= zThreshold).length}
                </span>
              </div>
              <div>
                Below -{zThreshold}σ:{" "}
                <span className="font-bold text-green-400">
                  {allPairs.filter((p) => p.zScore <= -zThreshold).length}
                </span>
              </div>
            </div>
          </div>
          <Button
            variant="outline"
            size="sm"
            className="w-full h-7 text-xs gap-1.5"
            onClick={handleExportCsv}
            disabled={filteredPairs.length === 0}
          >
            <Download className="w-3 h-3" /> Export CSV
          </Button>
        </div>
      </div>

      {/* Main content */}
      <div className="flex-1 flex flex-col overflow-hidden min-h-0">
        {isLoadingWorkbook || (ratioBusy && allPairs.length === 0) ? (
          <div className="flex flex-col items-center justify-center h-full gap-2 text-muted-foreground text-sm" data-testid="ratio-working">
            <Loader2 className="w-5 h-5 animate-spin" />
            {isLoadingWorkbook
              ? `Loading ticker data${loadProgress ? `: ${loadProgress.done.toLocaleString()} of ${loadProgress.total.toLocaleString()} names` : "..."}`
              : `Working out ${pairCountOf(tickerList.length).toLocaleString()} pairs...`}
          </div>
        ) : tickerList.length < 2 ? (
          <div className="flex items-center justify-center h-full text-muted-foreground text-sm">
            Pair Rank's scope needs at least 2 legs to show pair ratios
          </div>
        ) : (
          <div className="flex-1 flex flex-col overflow-hidden min-h-0">
            {/* Search bar */}
            <div className="flex items-center gap-2 px-3 py-1.5 border-b border-border bg-card/50 flex-shrink-0">
              <SlidersHorizontal className="w-3.5 h-3.5 text-muted-foreground flex-shrink-0" />
              <Input
                ref={searchRef}
                type="text"
                placeholder='Search pairs — e.g. "AMT", "AMT/SBAC", "PLD REXR", "WELL/health"'
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="h-6 text-[11px] font-mono bg-transparent border-none shadow-none focus-visible:ring-0 px-0 placeholder:text-muted-foreground dark:placeholder:text-muted-foreground/85"
                data-testid="pair-search"
              />
              {searchQuery && (
                <button
                  onClick={() => {
                    setSearchQuery("");
                    searchRef.current?.focus();
                  }}
                  className="text-muted-foreground hover:text-foreground transition-colors flex-shrink-0"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
              {searchQuery.trim() && (
                <span className="text-[10px] text-muted-foreground whitespace-nowrap">
                  {searchFilteredPairs.length.toLocaleString()} match
                  {searchFilteredPairs.length !== 1 ? "es" : ""}
                </span>
              )}
              {/* Basket legs — add baskets as one side of the ratio */}
              <div className="ml-auto flex-shrink-0 flex items-center gap-1.5">
                <Popover onOpenChange={(o) => { if (!o) setBasketLegFilter(""); }}>
                  <PopoverTrigger asChild>
                    <Button
                      variant="outline"
                      size="sm"
                      className={`h-6 px-2 text-[10px] font-mono gap-1 ${legKeys.length ? "text-amber-300 border-amber-500/40" : ""}`}
                      title="Add baskets as ratio legs: every name ÷ each chosen basket, plus basket ÷ basket"
                      data-testid="ratio-basket-legs"
                    >
                      {refreshingLegs ? <Loader2 className="w-3 h-3 animate-spin" /> : legKeys.length ? <Star className="w-3 h-3 text-amber-400" /> : <Plus className="w-3 h-3" />}
                      {legKeys.length ? `Basket legs (${legKeys.length})` : "Basket legs"}
                    </Button>
                  </PopoverTrigger>
                  <PopoverContent className="w-[340px] p-0" align="end">
                    <div className="p-2 border-b border-border space-y-1.5">
                      <div className="text-[11px] font-semibold">Baskets as ratio legs</div>
                      <div className="text-[10px] text-muted-foreground">
                        Each name ÷ each chosen basket, plus basket ÷ basket. Basket values use the basket's own weighting (same as Charts).
                      </div>
                      <Input
                        value={basketLegFilter}
                        onChange={(e) => setBasketLegFilter(e.target.value)}
                        placeholder="Filter baskets…"
                        className="h-6 text-[11px]"
                        data-testid="ratio-basket-legs-filter"
                      />
                      <label className="flex items-center gap-1.5 text-[10px] cursor-pointer">
                        <input
                          type="checkbox"
                          checked={basketPairsOnly}
                          onChange={(e) => setBasketPairsOnly(e.target.checked)}
                          data-testid="ratio-basket-pairs-only"
                        />
                        Only show pairs with a basket leg
                      </label>
                    </div>
                    <div className="max-h-[300px] overflow-y-auto py-1">
                      {matchBasketsByName(basketLegFilter, legOptions).map((b) => (
                        <label
                          key={b.id}
                          className="flex items-center gap-1.5 px-2 py-1 text-[11px] hover:bg-accent/50 cursor-pointer"
                          data-testid="ratio-basket-leg-option"
                        >
                          <input type="checkbox" checked={basketLegIds.includes(b.id)} onChange={() => toggleBasketLeg(b.id)} />
                          {/* Wraps instead of "…" (fit-to-window pop-up pass): basket names are the whole point of this list. */}
                          <span className="font-mono min-w-0 [overflow-wrap:anywhere]">{b.name}</span>
                          <span className="ml-auto text-[10px] text-muted-foreground whitespace-nowrap">{b.tickers.length} names</span>
                        </label>
                      ))}
                      {legOptions.length === 0 && (
                        <div className="px-2 py-1 text-[11px] text-muted-foreground">No baskets yet — create one on the Baskets page.</div>
                      )}
                    </div>
                    {basketLegIds.length > 0 && (
                      <div className="p-1.5 border-t border-border">
                        <button
                          onClick={() => setBasketLegIds([])}
                          className="text-[10px] text-muted-foreground hover:text-destructive flex items-center gap-1"
                          data-testid="ratio-basket-legs-clear"
                        >
                          <X className="w-2.5 h-2.5" /> Clear basket legs
                        </button>
                      </div>
                    )}
                  </PopoverContent>
                </Popover>
              </div>
            </div>
            {/* Table */}
            <ColumnFilterBar cf={cf} shown={colFilteredPairs.length} total={searchFilteredPairs.length} className="px-3 py-1 border-b border-border bg-card/30" />
            <div className="flex-1 overflow-auto">
              <table className="w-full table-fixed text-[11px] font-mono">
                <thead className="sticky top-0 z-20 bg-card border-b border-border [&_th]:bg-card">
                  <tr>
                    <th className={`text-left px-3 py-2 font-semibold text-muted-foreground ${legKeys.length ? "w-[260px]" : "w-[140px]"}`}><SortHeader label={rc.pair.label} hint={rc.pair.hint} columnKey="pair" sort={headerSort} filter={<ColumnFilterButton cf={cf} columnKey="pair" rows={searchFilteredPairs} />} /></th>
                    <th className="text-right px-2 py-2 font-semibold text-muted-foreground align-bottom w-[90px]"><SortHeader label={rc.ratio.label} hint={rc.ratio.hint} columnKey="ratio" sort={headerSort} align="right" filter={<ColumnFilterButton cf={cf} columnKey="ratio" rows={searchFilteredPairs} />} /></th>
                    <th className="text-right px-2 py-2 font-semibold text-muted-foreground align-bottom w-[90px]"><SortHeader label={rc.zscore.label} hint={rc.zscore.hint} columnKey="zscore" sort={headerSort} align="right" filter={<ColumnFilterButton cf={cf} columnKey="zscore" rows={searchFilteredPairs} />} /></th>
                    <th className="text-right px-2 py-2 font-semibold text-muted-foreground align-bottom w-[80px]"><SortHeader label={rc.mean.label} hint={rc.mean.hint} columnKey="mean" sort={headerSort} align="right" filter={<ColumnFilterButton cf={cf} columnKey="mean" rows={searchFilteredPairs} />} /></th>
                    <th className="text-right px-2 py-2 font-semibold text-muted-foreground align-bottom w-[80px]"><SortHeader label={rc.std.label} hint={rc.std.hint} columnKey="std" sort={headerSort} align="right" filter={<ColumnFilterButton cf={cf} columnKey="std" rows={searchFilteredPairs} />} /></th>
                    <th className="text-right px-2 py-2 font-semibold text-muted-foreground align-bottom w-[85px]"><SortHeader label={rc.chg30.label} hint={rc.chg30.hint} columnKey="chg30" sort={headerSort} align="right" filter={<ColumnFilterButton cf={cf} columnKey="chg30" rows={searchFilteredPairs} />} /></th>
                    <th className="text-right px-2 py-2 font-semibold text-muted-foreground align-bottom w-[85px]"><SortHeader label={rc.chg90.label} hint={rc.chg90.hint} columnKey="chg90" sort={headerSort} align="right" filter={<ColumnFilterButton cf={cf} columnKey="chg90" rows={searchFilteredPairs} />} /></th>
                    <th className="px-2 py-2 font-semibold text-muted-foreground align-bottom w-[180px] min-w-[180px] max-w-[180px]"><ColHead col="zchart" label="z history" hint={{ does: `Sparkline of the rolling log-ratio z over ${lookback === "all" ? "the full history" : lbLabel}.`, read: "Same z as the z column; the last point is today's value." }} /></th>
                  </tr>
                </thead>
                <tbody>
                  {pagedPairs.map((pair, idx) => (
                    <tr
                      key={`${pair.tickerA}-${pair.tickerB}`}
                      className="border-b border-border/20 hover:bg-accent/30 cursor-pointer group"
                      style={{ backgroundColor: zScoreBgColor(pair.zScore) }}
                      onClick={() => openPairOnCharts(pair.tickerA, pair.tickerB, metric)}
                      data-testid={`pair-row-${idx}`}
                    >
                      <td className="px-3 py-1.5 font-bold">
                        <div className="flex items-center">
                          <span className="truncate min-w-0" title={pairLabel(pair)}>
                            <span className={pair.tickerA.startsWith("BASKET:") ? "text-amber-300" : "text-foreground"}>{pair.labelA ?? pair.tickerA}</span>
                            <span className="text-muted-foreground dark:text-muted-foreground/85">/</span>
                            <span className={pair.tickerB.startsWith("BASKET:") ? "text-amber-300" : "text-foreground"}>{pair.labelB ?? pair.tickerB}</span>
                          </span>
                          <ValuationRowMark ticker={`${pair.tickerA}/${pair.tickerB}`} metrics={[metric]} />
                          <button
                            className="ml-auto pl-1 opacity-0 group-hover:opacity-100 text-muted-foreground hover:text-foreground transition-opacity"
                            title="View ratio + z-score detail charts"
                            onClick={(e) => {
                              e.stopPropagation();
                              setSelectedPair(pair);
                            }}
                            data-testid={`pair-detail-btn-${idx}`}
                          >
                            <Maximize2 className="w-3 h-3" />
                          </button>
                        </div>
                      </td>
                      <td className="text-right px-2 py-1.5">{pair.currentRatio.toFixed(3)}</td>
                      <td className="text-right px-2 py-1.5">
                        <span className={`font-bold ${zScoreTextCls(pair.zScore)}`}>
                          {pair.zScore >= 0 ? "+" : ""}{pair.zScore.toFixed(2)}
                        </span>
                      </td>
                      <td className="text-right px-2 py-1.5 text-muted-foreground">{pair.mean.toFixed(3)}</td>
                      <td className="text-right px-2 py-1.5 text-muted-foreground">{pair.std.toFixed(3)}</td>
                      <td className="text-right px-2 py-1.5">
                        <span className={chgCls(pair.pctChange30d)}>{fmtChg(pair.pctChange30d)}</span>
                      </td>
                      <td className="text-right px-2 py-1.5">
                        <span className={chgCls(pair.pctChange90d)}>{fmtChg(pair.pctChange90d)}</span>
                      </td>
                      <td
                        className="px-2 py-0.5 w-[180px] min-w-[180px] max-w-[180px] cursor-zoom-in"
                        title="View ratio + z-score detail charts"
                        onClick={(e) => {
                          e.stopPropagation();
                          setSelectedPair(pair);
                        }}
                        data-testid={`pair-spark-${idx}`}
                      >
                        <PairSparkline pair={pair} getZ={zSeriesOf} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {/* Pagination */}
              {colFilteredPairs.length > 100 && (
                <div className="flex items-center justify-between px-3 py-2 border-t border-border bg-card/50 text-xs">
                  <span className="text-muted-foreground">
                    Showing {page * 100 + 1}–{Math.min((page + 1) * 100, colFilteredPairs.length)} of{" "}
                    {colFilteredPairs.length.toLocaleString()} pairs
                  </span>
                  <div className="flex items-center gap-1">
                    <Button variant="ghost" size="sm" className="h-6 px-2 text-[10px]" disabled={page === 0} onClick={() => setPage(0)}>First</Button>
                    <Button variant="ghost" size="sm" className="h-6 px-2 text-[10px]" disabled={page === 0} onClick={() => setPage((p) => p - 1)}>Prev</Button>
                    <span className="px-2 font-mono text-muted-foreground">{page + 1} / {totalPages}</span>
                    <Button variant="ghost" size="sm" className="h-6 px-2 text-[10px]" disabled={page >= totalPages - 1} onClick={() => setPage((p) => p + 1)}>Next</Button>
                    <Button variant="ghost" size="sm" className="h-6 px-2 text-[10px]" disabled={page >= totalPages - 1} onClick={() => setPage(totalPages - 1)}>Last</Button>
                  </div>
                </div>
              )}
              {colFilteredPairs.length === 0 && (
                <div className="flex items-center justify-center h-[200px] text-muted-foreground text-sm">
                  {searchFilteredPairs.length > 0
                    ? "No pairs match the column filters"
                    : searchQuery.trim()
                    ? `No pairs matching "${searchQuery.trim()}"`
                    : filterMode === "extreme"
                    ? `No pairs beyond ±${zThreshold}σ`
                    : "No valid pairs found"}
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
