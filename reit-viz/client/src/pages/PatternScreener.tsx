// Reconstructed from recovered-bundle/PatternScreener-BVupFpw-.js on 2026-06-11
import { useState, useRef, useEffect, useMemo, useCallback } from "react";
import { yieldMain } from "@/lib/yieldMain";
import { splitPairSymbol } from "@/lib/pairSymbol";
import { sendConfigToCharts } from "@/lib/chartIndicatorHandoff";
import { useOptimizerClassFilter } from "@/lib/useOptimizerClassFilter";
import { useBasketScope, BasketScopeSelect } from "@/components/BasketScopeSelect";
import { ClassificationFiltersWithSource } from "@/components/ClassificationFiltersWithSource";
import { emptyClassFilters, applyClassFilters, serializeClassFilters, deserializeClassFilters, type ClassFilters } from "@/lib/dataService";
import { useGeoFilter } from "@/lib/useGeoFilter";
import { useWorkspaceTab } from "@/lib/workspaceContext";
import { usePairComboPicker } from "@/lib/usePairComboPicker";
import { U as UnifiedTickerPicker } from "@/components/UnifiedTickerPicker";
import { Card, CardHeader, CardTitle, CardContent } from "@/components/ui/card";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Select,
  SelectTrigger,
  SelectValue,
  SelectContent,
  SelectItem,
} from "@/components/ui/select";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Slider } from "@/components/ui/slider";
import { ScrollArea } from "@/components/ui/scroll-area";
import { AlertTriangle, ArrowUpDown, ChevronUp, ChevronDown, Loader2, ExternalLink } from "lucide-react";
import { S as SquareIcon } from "@/lib/square";
import { P as PlayIcon } from "@/lib/play";
import { fetchWorkbookTickers } from "@/lib/fetchWorkbookTickers";
import { isBasketSymbol } from "@/lib/basketSymbol";
import { fetchTickerOHLCV } from "@/lib/fetchTickerOHLCV";
import { getYahooPairsRatio } from "@/lib/yahooPairsRatio";
import { useBaskets } from "@/lib/baskets";
import { buildBasketOhlc, getBasketOhlc } from "@/lib/basketOhlc";
import { fetchWorkbookSeriesForTicker } from "@/lib/fetchWorkbookSeriesForTicker";
import { detectPatterns, getDefaultPatternOptions } from "@/lib/computeAutoTrendlines";
import { detectChannels, getDefaultChannelOptions } from "@/lib/computeAutoTrendlines";
import { PagePresets } from "@/components/PagePresets";
import { useColumnFilters, type FilterColumn } from "@/lib/columnFilters";
import { ColumnFilterBar, ColumnFilterButton } from "@/components/ColumnFilter";
import { useRunResultsState } from "@/lib/runResultsState";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------
interface PatternDef {
  id: string;
  label: string;
  dir: 1 | -1 | 0;
}

interface ChannelTypeDef {
  id: string;
  label: string;
}

interface ScreenerConfig {
  /** Bars the detectors run on (Charts' pattern panel offers the same). */
  timeframe: "daily" | "weekly" | "monthly";
  patternsEnabled: boolean;
  patternPivotLookback: number;
  patternMinR2: number;
  /** 0–100, same scale/default as Charts' Pattern panel. */
  patternSensitivity: number;
  patternMinTouches: number;
  patternMinBars: number;
  patternMaxBars: number;
  patternLookbackBars: number;
  patternEnabled: Record<string, boolean>;
  channelsEnabled: boolean;
  channelMinR2: number;
  channelMinContainment: number;
  channelMinTouches: number;
  channelStdevMult: number;
  channelMaxChannels: number;
  channelLookbacks: number[];
  channelTypes: Record<string, boolean>;
  minConfidence: number;
  maxAgeBars: number;
  directionFilter: string;
}

interface ScreenerHit {
  kind: "pattern" | "channel";
  ticker: string;
  scope: string;
  type: string;
  label: string;
  direction: 1 | -1 | 0;
  confidence: number;
  r2: number;
  touches: number;
  startTime: string;
  endTime: string;
  ageBars: number;
  /** 2-point line geometry of the hit (pattern sides/necklines, channel
   *  upper/lower) so "Chart" can seed exactly what was found instead of
   *  relying on Charts re-detecting with its own settings. */
  geom?: HitLine[];
}

interface HitLine {
  kind: "resistance" | "support";
  date1: string;
  price1: number;
  date2: string;
  price2: number;
  dashed?: boolean;
}

interface ScreenerRow {
  ticker: string;
  scope: string;
  status: "pending" | "running" | "ok" | "skipped" | "error";
  hits: ScreenerHit[];
  best?: ScreenerHit;
  errorMsg?: string;
}

interface OHLCBar {
  time: string;
  open: number;
  high: number;
  low: number;
  close: number;
}

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------
const PATTERN_DEFS: PatternDef[] = [
  { id: "asc_triangle", label: "Asc Triangle", dir: 1 },
  { id: "desc_triangle", label: "Desc Triangle", dir: -1 },
  { id: "sym_triangle", label: "Sym Triangle", dir: 0 },
  { id: "rising_wedge", label: "Rising Wedge", dir: -1 },
  { id: "falling_wedge", label: "Falling Wedge", dir: 1 },
  { id: "rectangle", label: "Rectangle", dir: 0 },
  { id: "head_shoulders", label: "H&S", dir: -1 },
  { id: "inv_head_shoulders", label: "Inverse H&S", dir: 1 },
  { id: "double_top", label: "Double Top", dir: -1 },
  { id: "double_bottom", label: "Double Bottom", dir: 1 },
  { id: "triple_top", label: "Triple Top", dir: -1 },
  { id: "triple_bottom", label: "Triple Bottom", dir: 1 },
  { id: "cup_handle", label: "Cup & Handle", dir: 1 },
  { id: "inv_cup_handle", label: "Inv Cup & Handle", dir: -1 },
  { id: "bull_flag", label: "Bull Flag", dir: 1 },
  { id: "bear_flag", label: "Bear Flag", dir: -1 },
  { id: "bull_pennant", label: "Bull Pennant", dir: 1 },
  { id: "bear_pennant", label: "Bear Pennant", dir: -1 },
  // Only keys emitted by lib/detectChartPatterns (via detectPatterns) belong
  // here; rounding tops/bottoms are not implemented.
];

const CHANNEL_TYPES: ChannelTypeDef[] = [
  { id: "regression", label: "Regression" },
  { id: "parallel", label: "Parallel" },
  { id: "log-regression", label: "Log Regression" },
];

const CONFIG_STORAGE_KEY = "reit-viz.patternScreener.config.v1";

const DEFAULT_CONFIG: ScreenerConfig = {
  timeframe: "daily",
  patternsEnabled: true,
  patternPivotLookback: 5,
  patternMinR2: 0.6,
  patternSensitivity: 60,
  patternMinTouches: 4,
  patternMinBars: 15,
  patternMaxBars: 120,
  patternLookbackBars: 500,
  patternEnabled: Object.fromEntries(PATTERN_DEFS.map((p) => [p.id, true])),
  channelsEnabled: true,
  channelMinR2: 0.4,
  channelMinContainment: 0.9,
  channelMinTouches: 4,
  channelStdevMult: 2,
  channelMaxChannels: 4,
  channelLookbacks: [60, 120, 250, 500],
  channelTypes: { regression: true, parallel: true, "log-regression": false },
  minConfidence: 0.5,
  maxAgeBars: 20,
  directionFilter: "any",
};

// ---------------------------------------------------------------------------
// Config persistence helpers
// ---------------------------------------------------------------------------
function loadConfig(): ScreenerConfig {
  try {
    const raw = localStorage.getItem(CONFIG_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_CONFIG };
    const parsed = JSON.parse(raw);
    return {
      ...DEFAULT_CONFIG,
      ...parsed,
      patternEnabled: { ...DEFAULT_CONFIG.patternEnabled, ...(parsed?.patternEnabled || {}) },
      channelTypes: { ...DEFAULT_CONFIG.channelTypes, ...(parsed?.channelTypes || {}) },
      channelLookbacks:
        Array.isArray(parsed?.channelLookbacks) && parsed.channelLookbacks.length > 0
          ? parsed.channelLookbacks
          : DEFAULT_CONFIG.channelLookbacks,
    };
  } catch {
    return { ...DEFAULT_CONFIG };
  }
}

function saveConfig(config: ScreenerConfig) {
  try {
    localStorage.setItem(CONFIG_STORAGE_KEY, JSON.stringify(config));
  } catch {}
}

// ---------------------------------------------------------------------------
// Build pattern options from config
// ---------------------------------------------------------------------------
function buildPatternOptions(config: ScreenerConfig) {
  return {
    ...getDefaultPatternOptions(),
    pivotLookback: config.patternPivotLookback,
    minR2: config.patternMinR2,
    sensitivity: config.patternSensitivity ?? 60,
    minTouches: config.patternMinTouches,
    minBars: config.patternMinBars,
    maxBars: config.patternMaxBars,
    lookbackBars: config.patternLookbackBars,
    enabled: { ...config.patternEnabled },
    maxPatterns: 12,
  };
}

function buildChannelOptions(config: ScreenerConfig) {
  const activeTypes = Object.keys(config.channelTypes).filter((k) => config.channelTypes[k]);
  return {
    ...getDefaultChannelOptions(),
    types: activeTypes.length > 0 ? activeTypes : ["regression"],
    stdevMult: config.channelStdevMult,
    minR2: config.channelMinR2,
    minContainment: config.channelMinContainment,
    minTouches: config.channelMinTouches,
    maxChannels: config.channelMaxChannels,
    lookbackBars: config.channelLookbacks,
  };
}

// ---------------------------------------------------------------------------
// Data converters
// ---------------------------------------------------------------------------
function ohlcvResultToBars(r: import("@/lib/fetchTickerOHLCV").OHLCVResult): OHLCBar[] {
  return r.dates.map((time, i) => ({
    time,
    open: r.opens[i],
    high: r.highs[i],
    low: r.lows[i],
    close: r.closes[i],
  }));
}

function ohlcToCloseSeries(bars: OHLCBar[]) {
  return bars.map((b) => ({ time: b.time, value: b.close }));
}

function ohlcToBars(bars: OHLCBar[]) {
  return bars.map((b) => ({ time: b.time, value: b.close, high: b.high, low: b.low }));
}

/** Weekly / monthly bars from daily {time,value[,high,low]} points: last value,
 *  max high, min low per period, stamped with the period's last date. */
function resampleBars<T extends { time: string; value: number; high?: number; low?: number }>(pts: T[], tf: "weekly" | "monthly"): T[] {
  const out: T[] = [];
  let key = "";
  for (const p of pts) {
    const k = tf === "monthly" ? p.time.slice(0, 7) : weekKey(p.time);
    if (k === key && out.length) {
      const a = out[out.length - 1];
      out[out.length - 1] = {
        ...p,
        ...(p.high !== undefined || a.high !== undefined ? { high: Math.max(a.high ?? a.value, p.high ?? p.value) } : {}),
        ...(p.low !== undefined || a.low !== undefined ? { low: Math.min(a.low ?? a.value, p.low ?? p.value) } : {}),
      };
    } else {
      out.push({ ...p });
      key = k;
    }
  }
  return out;
}

function weekKey(date: string): string {
  const dt = new Date(date + "T00:00:00Z");
  dt.setUTCDate(dt.getUTCDate() + 4 - (dt.getUTCDay() || 7));
  const y0 = Date.UTC(dt.getUTCFullYear(), 0, 1);
  return `${dt.getUTCFullYear()}-W${Math.ceil(((dt.getTime() - y0) / 86400000 + 1) / 7)}`;
}

function filterFiniteValues(series: { time: string; value: number }[]) {
  return series.filter((p) => Number.isFinite(p.value)).map((p) => ({ time: p.time, value: p.value }));
}

function ratioToSeries(
  data: import("@/lib/yahooPairsRatio").PairRatioData | null
): { time: string; value: number }[] {
  if (!data) return [];
  const ratio = data.ratio ?? [];
  const dates = data.dates ?? [];
  return ratio.map((value, i) => ({ time: dates[i] ?? String(i), value }));
}

// ---------------------------------------------------------------------------
// Helper functions
// ---------------------------------------------------------------------------
function getPatternLabel(id: string): string {
  return PATTERN_DEFS.find((p) => p.id === id)?.label ?? id;
}

function getDirectionLabel(dir: number): string {
  return dir === 1 ? "Bull" : dir === -1 ? "Bear" : "Neutral";
}

function directionTextClass(dir: number): string {
  return dir === 1 ? "text-emerald-400" : dir === -1 ? "text-rose-400" : "text-amber-300";
}

function matchesDirectionFilter(dir: number, filter: string): boolean {
  if (filter === "any") return true;
  if (filter === "bull") return dir === 1;
  if (filter === "bear") return dir === -1;
  return dir === 0;
}

// Column filters for the results table (Conf is a 0–1 fraction shown as % → ×100).
const HIT_COLUMNS: FilterColumn<ScreenerHit>[] = [
  { key: "ticker", type: "text", label: "Scope", get: (h) => h.scope },
  { key: "kind", type: "cat", label: "Kind", get: (h) => (h.kind === "pattern" ? "Pattern" : "Channel") },
  { key: "type", type: "cat", label: "Type", get: (h) => h.label },
  { key: "direction", type: "cat", label: "Dir", get: (h) => getDirectionLabel(h.direction) },
  { key: "confidence", type: "num", label: "Conf %", get: (h) => (Number.isFinite(h.confidence) ? Math.round(h.confidence * 100) : null) },
  { key: "r2", type: "num", label: "R²", get: (h) => h.r2 },
  { key: "touches", type: "num", label: "Touch", get: (h) => (h.touches ? h.touches : null) },
  { key: "ageBars", type: "num", label: "Age (bars)", get: (h) => h.ageBars },
  { key: "endTime", type: "date", label: "End", get: (h) => h.endTime?.slice(0, 10) || null },
];

// ---------------------------------------------------------------------------
// Main PatternScreener page
// ---------------------------------------------------------------------------
export default function PatternScreener() {
  const [allTickers, setAllTickers] = useState<{ ticker: string }[]>([]);
  const [scope, setScope] = useState("universe");
  const [displayMode, setDisplayMode] = useState("latest");
  const [config, setConfig] = useState<ScreenerConfig>(() => loadConfig());
  const [singleTicker, setSingleTicker] = useState("");
  const [pairTickerA, setPairTickerA] = useState("");
  const [pairTickerB, setPairTickerB] = useState("");
  const { baskets } = useBaskets();
  const [selectedBasketId, setSelectedBasketId] = useState("");

  const classFilterHook = useOptimizerClassFilter(allTickers as any[], scope === "universe", "ps-clf");
  const pairComboHook = usePairComboPicker(allTickers.map((t: { ticker: string }) => t.ticker), scope === "pairCombo", "ps-pc");

  // Classification-filter + manual-ticker state for the universe scope
  const [clfFilters, setClfFilters] = useState<ClassFilters>(() => emptyClassFilters());
  const [clfSearch, setClfSearch] = useState("");
  const [clfManualTickers, setClfManualTickers] = useState<Set<string>>(new Set());
  const geo = useGeoFilter(allTickers as any[], "ps-clf-geo");
  const basketScope = useBasketScope("reit-viz:basket-scope:pattern-screener");
  const universeFilteredTickers = useMemo(
    () => geo.filterByGeo(applyClassFilters(allTickers as any[], clfFilters, clfSearch, clfManualTickers))
      .filter((t: any) => basketScope.inScope(t.ticker)),
    [allTickers, clfFilters, clfSearch, clfManualTickers, geo.filterByGeo, basketScope.members, basketScope.inScope]
  );

  // Restored from localStorage on mount; persisted whole (every ScreenerHit
  // field, geom included — the Charts hand-off seeds from it) once per run.
  const { results: rows, setResults: setRows, persistResults } =
    useRunResultsState<ScreenerRow>("pattern-screener:rows", (r) => r);
  const [isRunning, setIsRunning] = useState(false);
  const [progress, setProgress] = useState({ done: 0, total: 0 });
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const cancelRef = useRef(false);

  // Persist config
  useEffect(() => {
    saveConfig(config);
  }, [config]);

  // Load tickers on mount
  useEffect(() => {
    fetchWorkbookTickers().then((tickers: Array<{ ticker: string }>) => {
      setAllTickers(tickers);
      if (tickers.length > 0) {
        setSingleTicker((prev) => prev || tickers[0].ticker);
        setPairTickerA((prev) => prev || tickers[0].ticker);
        setPairTickerB((prev) => prev || (tickers[1]?.ticker ?? tickers[0].ticker));
      }
    });
  }, []);

  // Auto-select basket
  useEffect(() => {
    if (!selectedBasketId && baskets.length > 0) {
      setSelectedBasketId(baskets[0].id);
    }
  }, [baskets, selectedBasketId]);

  // Build work items
  const workItems = useMemo(() => {
    if (scope === "single") {
      if (!singleTicker) return [];
      return [
        {
          key: singleTicker,
          label: singleTicker,
          loader: async () => {
            const result = await fetchTickerOHLCV(singleTicker);
            const bars = ohlcvResultToBars(result);
            return { ohlcLike: result, series: ohlcToCloseSeries(bars), bars: ohlcToBars(bars) };
          },
        },
      ];
    }
    if (scope === "universe") {
      const tickers =
        universeFilteredTickers.length > 0
          ? universeFilteredTickers
          : (allTickers as any[]).filter((t: any) => basketScope.inScope(t.ticker));
      return tickers.map((t: { ticker: string }) => ({
        key: t.ticker,
        label: t.ticker,
        loader: async () => {
          const result = await fetchTickerOHLCV(t.ticker);
          const bars = ohlcvResultToBars(result);
          return { ohlcLike: result, series: ohlcToCloseSeries(bars), bars: ohlcToBars(bars) };
        },
      }));
    }
    if (scope === "pair") {
      if (!pairTickerA || !pairTickerB) return [];
      const pairKey = `${pairTickerA}/${pairTickerB}`;
      return [
        {
          key: pairKey,
          label: pairKey,
          loader: async () => {
            const data = await getYahooPairsRatio(pairTickerA, pairTickerB, "close", "close");
            const series = filterFiniteValues(ratioToSeries(data));
            return {
              ohlcLike: null,
              series,
              bars: series,
            };
          },
        },
      ];
    }
    if (scope === "pairCombo") {
      return pairComboHook.pairs.map((pair: any) => ({
        key: pair.label,
        label: pair.label,
        loader: async () => {
          const data = await getYahooPairsRatio(pair.a, pair.b, "close", "close");
          const series = filterFiniteValues(ratioToSeries(data));
          return {
            ohlcLike: null,
            series,
            bars: series,
          };
        },
      }));
    }
    if (scope === "basket") {
      const basket = baskets.find((b: any) => b.id === selectedBasketId);
      if (!basket) return [];
      return [
        {
          key: `BASKET:${basket.name}`,
          label: `Basket: ${basket.name}`,
          loader: async () => {
            // Weighted basket aggregate (same path as Levels): closes + highs/lows when available.
            const agg = basket.tickers?.length
              ? await getBasketOhlc(buildBasketOhlc(basket.tickers, basket, { weighting: basket.weighting, rebalance: basket.rebalance })).catch(() => null)
              : null;
            if (!agg || !agg.dates?.length) throw new Error("no basket data");
            const n = agg.closes.length;
            const hi = Array.isArray(agg.highs) && agg.highs.length === n ? agg.highs : agg.closes;
            const lo = Array.isArray(agg.lows) && agg.lows.length === n ? agg.lows : agg.closes;
            const series = filterFiniteValues(agg.dates.map((t: string, i: number) => ({ time: t, value: agg.closes[i] })));
            const bars = agg.dates.flatMap((t: string, i: number) => (Number.isFinite(agg.closes[i]) ? [{ time: t, value: agg.closes[i], high: hi[i], low: lo[i] }] : []));
            return { ohlcLike: null, series, bars };
          },
        },
      ];
    }
    return [];
  }, [scope, singleTicker, universeFilteredTickers, allTickers, pairTickerA, pairTickerB, pairComboHook.pairs, baskets, selectedBasketId, basketScope.members, basketScope.inScope]);

  const handleRun = useCallback(async () => {
    if (workItems.length === 0) {
      setErrorMessage("No items in the selected scope.");
      return;
    }
    setIsRunning(true);
    setErrorMessage(null);
    cancelRef.current = false;
    setRows(
      workItems.map((item: any) => ({
        ticker: item.key,
        scope: item.label,
        status: "pending",
        hits: [],
      }))
    );
    setProgress({ done: 0, total: workItems.length });

    const patternOpts = buildPatternOptions(config);
    const channelOpts = buildChannelOptions(config);
    const CONCURRENCY = 6;
    let idx = 0;

    async function processNext() {
      while (!cancelRef.current) {
        const i = idx++;
        if (i >= workItems.length) return;
        const item = workItems[i];
        // Loaders resolve from the in-memory cache once warm, and a resolved
        // await never leaves the task — without a real yield the whole run
        // (detectors × every ticker) was one uninterruptible main-thread task.
        await yieldMain();

        setRows((prev) => {
          const next = prev.slice();
          if (next[i]) next[i] = { ...next[i], status: "running" };
          return next;
        });

        try {
          const loaded = await item.loader();
          const tf = config.timeframe ?? "daily";
          const series = tf === "daily" ? loaded.series : resampleBars(loaded.series, tf);
          const bars = tf === "daily" ? loaded.bars : resampleBars(loaded.bars as any[], tf);
          const minBars = Math.max(patternOpts.minBars ?? 0, channelOpts.minBars ?? 0);
          if (series.length < minBars) {
            setRows((prev) => {
              const next = prev.slice();
              if (next[i]) next[i] = { ...next[i], status: "skipped", errorMsg: "Too few bars" };
              return next;
            });
            continue; // next item (a `return` here ended this lane early)
          }

          const hits: ScreenerHit[] = [];
          const lastIdx = series.length - 1;

          if (config.patternsEnabled) {
            try {
              const patterns = detectPatterns(series, patternOpts);
              for (const p of patterns) {
                const lastClose = Number((series[lastIdx] as { value?: number } | undefined)?.value ?? NaN);
                const geom: HitLine[] = [];
                const cand: { mid: number; line: HitLine }[] = [];
                for (const ln of (p.lines ?? []) as { points: { idx: number; price: number }[]; dashed?: boolean }[]) {
                  let pts = ln?.points ?? [];
                  if (pts.length < 2) continue;
                  // Polylines (H&S shoulders, cup arc, flag handle) travel as
                  // consecutive 2-point segments; long arcs are thinned to ≤8.
                  if (pts.length > 9) {
                    const step = (pts.length - 1) / 8;
                    pts = Array.from({ length: 9 }, (_, k) => pts[Math.round(k * step)]);
                  }
                  for (let k = 0; k + 1 < pts.length; k++) {
                    const t1 = series[pts[k].idx]?.time, t2 = series[pts[k + 1].idx]?.time;
                    if (!t1 || !t2 || String(t1) >= String(t2)) continue;
                    const mid = (pts[k].price + pts[k + 1].price) / 2;
                    cand.push({ mid, line: { kind: Number.isFinite(lastClose) && mid < lastClose ? "support" : "resistance", date1: String(t1), price1: pts[k].price, date2: String(t2), price2: pts[k + 1].price, dashed: !!ln.dashed } });
                  }
                }
                // Two solid boundary lines (triangle/wedge/rectangle sides): the
                // upper one is resistance, the lower one support, whatever the
                // last close is doing. Necklines (dashed) keep the close rule.
                const solid = cand.filter((c) => !c.line.dashed);
                if (solid.length === 2) {
                  const [a, b] = solid;
                  (a.mid >= b.mid ? a : b).line.kind = "resistance";
                  (a.mid >= b.mid ? b : a).line.kind = "support";
                }
                for (const c of cand) geom.push(c.line);
                hits.push({
                  kind: "pattern",
                  ticker: item.key,
                  scope: item.label,
                  type: p.type,
                  label: p.label || getPatternLabel(p.type),
                  direction: p.direction,
                  confidence: p.confidence,
                  r2: p.r2 ?? 0,
                  touches: p.touches ?? 0,
                  startTime: p.startTime,
                  endTime: p.endTime,
                  ageBars: Math.max(0, lastIdx - p.endIndex),
                  geom: geom.length ? geom : undefined,
                });
              }
            } catch {}
          }

          if (config.channelsEnabled) {
            try {
              const channels = detectChannels(bars, channelOpts);
              for (const ch of channels) {
                const dir: 1 | -1 | 0 =
                  ch.slope > 1e-4 ? 1 : ch.slope < -1e-4 ? -1 : 0;
                const d1 = String(bars[ch.startIdx]?.time ?? ""), d2 = String(bars[ch.endIdx]?.time ?? "");
                const up = ch.upper ?? [], lo = ch.lower ?? [];
                const geom: HitLine[] = d1 && d2 && d1 < d2 && up.length > 1 && lo.length > 1
                  ? ([
                      { kind: "resistance" as const, date1: d1, price1: up[0], date2: d2, price2: up[up.length - 1] },
                      { kind: "support" as const, date1: d1, price1: lo[0], date2: d2, price2: lo[lo.length - 1] },
                    ] as HitLine[]).filter((l) => Number.isFinite(l.price1) && Number.isFinite(l.price2))
                  : [];
                hits.push({
                  kind: "channel",
                  ticker: item.key,
                  scope: item.label,
                  type: ch.type,
                  label: ch.label,
                  direction: dir,
                  confidence: ch.score,
                  r2: ch.r2 ?? 0,
                  touches: 0,
                  startTime: String(bars[ch.startIdx]?.time ?? ""),
                  endTime: String(bars[ch.endIdx]?.time ?? ""),
                  ageBars: Math.max(0, lastIdx - ch.endIdx),
                  geom: geom.length ? geom : undefined,
                });
              }
            } catch {}
          }

          hits.sort((a, b) => b.confidence - a.confidence);
          const best = hits.length > 0 ? hits[0] : undefined;

          setRows((prev) => {
            const next = prev.slice();
            if (next[i]) next[i] = { ...next[i], status: "ok", hits, best };
            return next;
          });
        } catch (err: any) {
          setRows((prev) => {
            const next = prev.slice();
            if (next[i]) next[i] = { ...next[i], status: "error", errorMsg: String(err?.message ?? err) };
            return next;
          });
        } finally {
          setProgress((prev) => ({ done: prev.done + 1, total: prev.total }));
        }
      }
    }

    const workers = Array.from({ length: Math.min(CONCURRENCY, workItems.length) }, () =>
      processNext()
    );
    await Promise.all(workers);
    setIsRunning(false);
  }, [workItems, config]);

  const handleStop = useCallback(() => {
    cancelRef.current = true;
  }, []);

  // Persist once per run, on the render that turns isRunning off: the loop
  // builds rows through functional updates, so the final array is only known
  // once those have flushed — and setIsRunning(false) is queued after the
  // last of them. Stop ends the run the same way, so it lands here too.
  const runWasActiveRef = useRef(false);
  useEffect(() => {
    if (isRunning) { runWasActiveRef.current = true; return; }
    if (!runWasActiveRef.current) return;
    runWasActiveRef.current = false;
    persistResults(rows);
  }, [isRunning, rows, persistResults]);

  const filteredHits = useMemo(() => {
    const hits: ScreenerHit[] = [];
    for (const row of rows) {
      if (row.status !== "ok") continue;
      const rowHits = displayMode === "latest" ? (row.best ? [row.best] : []) : row.hits;
      for (const hit of rowHits) {
        if (hit.confidence < config.minConfidence) continue;
        if (config.maxAgeBars > 0 && hit.ageBars > config.maxAgeBars) continue;
        if (!matchesDirectionFilter(hit.direction, config.directionFilter)) continue;
        hits.push(hit);
      }
    }
    return hits;
  }, [rows, displayMode, config.minConfidence, config.maxAgeBars, config.directionFilter]);

  const [sortColumn, setSortColumn] = useState("confidence");
  const [sortDir, setSortDir] = useState<"asc" | "desc">("desc");
  const cf = useColumnFilters(HIT_COLUMNS, { persistKey: "pattern-screener" });

  // ── Saved workspace: settings only (rows live in useRunResultsState) ──
  const serializeWorkspace = useCallback(() => ({
    scope, displayMode, config,
    singleTicker, pairTickerA, pairTickerB, selectedBasketId,
    pairCombo: pairComboHook.serialize(),
    clfFilters: serializeClassFilters(clfFilters),
    clfSearch,
    clfManualTickers: [...clfManualTickers],
    geoNations: [...geo.state.nations],
    geoExchanges: [...geo.state.exchanges],
    basketScopeId: basketScope.basketId,
    sortColumn, sortDir,
    colFilters: cf.filters,
  }), [scope, displayMode, config, singleTicker, pairTickerA, pairTickerB, selectedBasketId, pairComboHook.serialize, clfFilters, clfSearch, clfManualTickers, geo.state.nations, geo.state.exchanges, basketScope.basketId, sortColumn, sortDir, cf.filters]);
  const restoreWorkspace = useCallback((s: any) => {
    if (!s || typeof s !== "object") return;
    if (["single", "universe", "pair", "pairCombo", "basket"].includes(s.scope)) setScope(s.scope);
    if (s.displayMode === "latest" || s.displayMode === "all") setDisplayMode(s.displayMode);
    if (s.config && typeof s.config === "object") setConfig((prev) => ({ ...prev, ...s.config }));
    if (typeof s.singleTicker === "string") setSingleTicker(s.singleTicker);
    if (typeof s.pairTickerA === "string") setPairTickerA(s.pairTickerA);
    if (typeof s.pairTickerB === "string") setPairTickerB(s.pairTickerB);
    if (typeof s.selectedBasketId === "string") setSelectedBasketId(s.selectedBasketId);
    if (s.pairCombo) pairComboHook.hydrate(s.pairCombo);
    if (s.clfFilters !== undefined) setClfFilters(deserializeClassFilters(s.clfFilters));
    if (typeof s.clfSearch === "string") setClfSearch(s.clfSearch);
    if (Array.isArray(s.clfManualTickers)) setClfManualTickers(new Set(s.clfManualTickers));
    if (Array.isArray(s.geoNations)) geo.setNations(new Set(s.geoNations));
    if (Array.isArray(s.geoExchanges)) geo.setExchanges(new Set(s.geoExchanges));
    if (typeof s.basketScopeId === "string") basketScope.setBasketId(s.basketScopeId);
    if (typeof s.sortColumn === "string") setSortColumn(s.sortColumn);
    if (s.sortDir === "asc" || s.sortDir === "desc") setSortDir(s.sortDir);
    if (s.colFilters !== undefined) cf.setAll(s.colFilters);
  }, [pairComboHook.hydrate, geo.setNations, geo.setExchanges, basketScope.setBasketId, cf.setAll]);
  useWorkspaceTab("pattern-screener", serializeWorkspace, restoreWorkspace);

  const sortedHits = useMemo(() => {
    const list = cf.apply(filteredHits).slice();
    const multiplier = sortDir === "asc" ? 1 : -1;
    list.sort((a, b) => {
      let va: any, vb: any;
      switch (sortColumn) {
        case "ticker": va = a.ticker; vb = b.ticker; break;
        case "kind": va = a.kind; vb = b.kind; break;
        case "type": va = a.type; vb = b.type; break;
        case "direction": va = a.direction; vb = b.direction; break;
        case "confidence": va = a.confidence; vb = b.confidence; break;
        case "r2": va = a.r2; vb = b.r2; break;
        case "touches": va = a.touches; vb = b.touches; break;
        case "ageBars": va = a.ageBars; vb = b.ageBars; break;
        case "endTime": va = a.endTime; vb = b.endTime; break;
        default: va = 0; vb = 0;
      }
      return typeof va === "string" && typeof vb === "string"
        ? multiplier * va.localeCompare(vb)
        : multiplier * (va - vb);
    });
    return list;
  }, [filteredHits, cf.apply, sortColumn, sortDir]);

  const handleSort = (col: string) => {
    if (sortColumn === col) {
      setSortDir((d) => (d === "asc" ? "desc" : "asc"));
    } else {
      setSortColumn(col);
      setSortDir("desc");
    }
  };

  const sortIcon = (col: string) => {
    if (sortColumn !== col) return null;
    return sortDir === "asc" ? (
      <ChevronUp className="inline w-3 h-3 ml-0.5" />
    ) : (
      <ChevronDown className="inline w-3 h-3 ml-0.5" />
    );
  };

  const stats = useMemo(() => {
    const ok = rows.filter((r) => r.status === "ok").length;
    const err = rows.filter((r) => r.status === "error").length;
    const sk = rows.filter((r) => r.status === "skipped").length;
    const totalHits = rows.reduce((s, r) => s + r.hits.length, 0);
    const filteredHitsCount = filteredHits.length;
    return { ok, err, sk, totalHits, filteredHits: filteredHitsCount };
  }, [rows, filteredHits]);

  const handleChartNavigate = (ticker: string, hit?: ScreenerHit) => {
    // Pair rows plot the A/B ratio (research view); its pane anchors on leg A,
    // so seeds key on leg A with metric "ratio" (shared splitter keeps basket
    // ids intact).
    const legs = ticker.includes("/") ? splitPairSymbol(ticker) : null;
    // Basket work items are keyed BASKET:<name> (display); Dashboard resolves
    // baskets by ID, so hand off the id token.
    const basketId = (t: string) => {
      if (!/^BASKET:/i.test(t)) return t;
      const token = t.slice("BASKET:".length);
      const b = baskets.find((x: any) => x.id === token) ?? baskets.find((x: any) => x.name === token);
      return b ? `BASKET:${b.id}` : t;
    };
    const sym = basketId(legs ? legs[0] : ticker);
    // Seed the hit's own geometry through the shared trendline seed protocol
    // (same keys /levels uses) so Charts draws exactly what the screener found;
    // ChartPane derives the per-bar slope from the two anchor points.
    if (hit?.geom?.length) {
      try {
        const key = sym.toUpperCase();
        const seeds = hit.geom.map((g) => ({
          kind: g.kind, date1: g.date1, price1: g.price1, date2: g.date2, price2: g.price2,
          broken: !!g.dashed, futureBars: 1, metric: legs ? "ratio" : "close", hidden: false,
          createdAt: Date.now(), source: `pattern-screener:${hit.type}`, label: hit.label,
        }));
        for (const store of ["reit-viz-trendline-seeds-v1", "reit-viz-trendline-persistent-v1"]) {
          let obj: Record<string, unknown[]> = {};
          try { obj = JSON.parse(localStorage.getItem(store) || "{}") || {}; } catch {}
          const prev = Array.isArray(obj[key]) ? (obj[key] as unknown[]) : [];
          // replace any earlier screener seeds for this ticker (one hit at a time)
          const kept = prev.filter((x: any) => !(typeof x?.source === "string" && x.source.startsWith("pattern-screener:")));
          obj[key] = [...kept, ...seeds];
          localStorage.setItem(store, JSON.stringify(obj));
        }
      } catch {}
    }
    // Research view: ONE pane — the ticker's price, or the pair's A/B ratio.
    sendConfigToCharts({
      ticker: legs ? `${sym}/${basketId(legs[1])}` : sym,
      label: hit ? `${hit.label}` : "Pattern screen",
      source: "research:pattern",
      indicators: [],
    });
  };

  return (
    <div className="h-full overflow-y-auto p-4 space-y-4" data-testid="page-pattern-screener">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <AlertTriangle className="w-5 h-5 text-amber-400" />
          <h1 className="text-lg font-semibold">Pattern Screener</h1>
          <Badge variant="outline" className="text-[10px]">Patterns + Channels</Badge>
          <PagePresets
            storageKey="reit-viz:pattern-screener:presets"
            capture={() => ({ ...config, colFilters: cf.filters })}
            apply={(cfg) => {
              const { colFilters, ...rest } = (cfg ?? {}) as any;
              setConfig((prev) => ({ ...prev, ...rest }));
              if (colFilters !== undefined) cf.setAll(colFilters);
            }}
            testIdPrefix="pattern-presets"
          />
        </div>
        <div className="flex items-center gap-2">
          <Tabs value={displayMode} onValueChange={setDisplayMode}>
            <TabsList className="h-7">
              <TabsTrigger value="latest" className="text-xs px-3">Latest per ticker</TabsTrigger>
              <TabsTrigger value="all" className="text-xs px-3">All hits</TabsTrigger>
            </TabsList>
          </Tabs>
          {isRunning ? (
            <Button size="sm" variant="destructive" onClick={handleStop} data-testid="btn-stop">
              <SquareIcon className="w-3 h-3 mr-1" /> Stop
            </Button>
          ) : (
            <Button size="sm" onClick={handleRun} disabled={workItems.length === 0} data-testid="btn-run">
              <PlayIcon className="w-3 h-3 mr-1" /> Run ({workItems.length})
            </Button>
          )}
        </div>
      </div>

      {/* Scope tabs */}
      <Tabs value={scope} onValueChange={setScope}>
        <TabsList className="h-8">
          <TabsTrigger value="single" className="text-xs">Single</TabsTrigger>
          <TabsTrigger value="universe" className="text-xs">Universe</TabsTrigger>
          <TabsTrigger value="pair" className="text-xs">Pair</TabsTrigger>
          <TabsTrigger value="pairCombo" className="text-xs">Pair-Combo</TabsTrigger>
          <TabsTrigger value="basket" className="text-xs">Basket</TabsTrigger>
        </TabsList>
      </Tabs>

      <div className="grid grid-cols-1 lg:grid-cols-[360px_1fr] gap-4">
        {/* Config panel */}
        <Card>
          <CardHeader className="py-2 px-3">
            <CardTitle className="text-xs">Scope & Config</CardTitle>
          </CardHeader>
          <CardContent className="px-3 pb-3 space-y-3">
            {/* Scope-specific inputs */}
            {scope === "single" && (
              <div className={isBasketSymbol(singleTicker) ? "opacity-40 pointer-events-none" : ""}>
                <UnifiedTickerPicker
                  tickers={allTickers}
                  value={isBasketSymbol(singleTicker) ? "" : singleTicker}
                  onChange={setSingleTicker}
                  disabled={isRunning}
                  label="Ticker"
                />
              </div>
            )}
            {scope === "universe" && (
              <div className="space-y-2">
                <Label className="text-xs">Universe filter</Label>
                <ClassificationFiltersWithSource
                  workbookTickers={allTickers}
                  filters={clfFilters}
                  onFiltersChange={setClfFilters}
                  search={clfSearch}
                  onSearchChange={setClfSearch}
                  manualTickers={clfManualTickers}
                  onManualTickersChange={setClfManualTickers}
                  filteredCount={universeFilteredTickers.length}
                  totalCount={allTickers.length}
                  testIdPrefix="ps-clf"
                  extraFilters={
                    <>
                      {geo.geoFilterUI}
                      <BasketScopeSelect scope={basketScope} className="h-6 w-[140px] text-[10px] font-mono" />
                    </>
                  }
                />
                <div className="text-[11px] text-muted-foreground">
                  {universeFilteredTickers.length} tickers selected
                </div>
              </div>
            )}
            {scope === "pair" && (
              <div className="grid grid-cols-2 gap-2">
                <UnifiedTickerPicker tickers={allTickers} value={pairTickerA} onChange={setPairTickerA} disabled={isRunning} label="A" />
                <UnifiedTickerPicker tickers={allTickers} value={pairTickerB} onChange={setPairTickerB} disabled={isRunning} label="B" />
              </div>
            )}
            {scope === "pairCombo" && (
              <div className="space-y-2">
                {pairComboHook.ui}
                <div className="text-[11px] text-muted-foreground">
                  {pairComboHook.cappedPairCount} pairs{" "}
                  {pairComboHook.capped && <span className="text-amber-400">(capped)</span>}
                </div>
              </div>
            )}
            {scope === "basket" && (
              <div className="space-y-2">
                <Label className="text-xs">Basket</Label>
                <Select value={selectedBasketId} onValueChange={setSelectedBasketId} disabled={isRunning}>
                  <SelectTrigger className="h-7 text-xs" data-testid="select-basket">
                    <SelectValue placeholder="Pick a basket" />
                  </SelectTrigger>
                  <SelectContent>
                    {baskets.length === 0 && <SelectItem value="__none" disabled>(no baskets)</SelectItem>}
                    {baskets.map((b: any) => (
                      <SelectItem key={b.id} value={b.id}>
                        {b.name} · {b.tickers.length} tickers
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            )}

            {/* Pattern detection settings */}
            <div className="border-t border-border pt-3 space-y-3">
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <Label className="text-xs flex items-center gap-2">
                    <Checkbox
                      checked={config.patternsEnabled}
                      onCheckedChange={(v) => setConfig((c) => ({ ...c, patternsEnabled: !!v }))}
                      data-testid="cb-patterns-enabled"
                    />
                    Detect Patterns
                  </Label>
                </div>
                {config.patternsEnabled && (
                  <>
                    <div>
                      <div className="flex justify-between text-[10px] text-muted-foreground">
                        <span title="Same scale as the Charts Pattern panel (default 60). Higher = more, looser patterns.">Sensitivity</span>
                        <span>{config.patternSensitivity ?? 60}</span>
                      </div>
                      <Slider
                        value={[config.patternSensitivity ?? 60]}
                        min={0} max={100} step={5}
                        onValueChange={([v]) => setConfig((c) => ({ ...c, patternSensitivity: v }))}
                        data-testid="sl-pat-sensitivity"
                      />
                    </div>
                    <div>
                      <div className="flex justify-between text-[10px] text-muted-foreground">
                        <span>Min touches</span>
                        <span>{config.patternMinTouches}</span>
                      </div>
                      <Slider
                        value={[config.patternMinTouches]}
                        min={2} max={10} step={1}
                        onValueChange={([v]) => setConfig((c) => ({ ...c, patternMinTouches: v }))}
                      />
                    </div>
                    <div>
                      <div className="flex justify-between text-[10px] text-muted-foreground">
                        <span>Pivot lookback</span>
                        <span>{config.patternPivotLookback}</span>
                      </div>
                      <Slider
                        value={[config.patternPivotLookback]}
                        min={2} max={12} step={1}
                        onValueChange={([v]) => setConfig((c) => ({ ...c, patternPivotLookback: v }))}
                      />
                    </div>
                    <div>
                      <div className="flex justify-between text-[10px] text-muted-foreground">
                        <span>Scan last N bars</span>
                        <span>{config.patternLookbackBars}</span>
                      </div>
                      <Slider
                        value={[config.patternLookbackBars]}
                        min={100} max={1500} step={50}
                        onValueChange={([v]) => setConfig((c) => ({ ...c, patternLookbackBars: v }))}
                      />
                    </div>
                    <div className="grid grid-cols-2 gap-1">
                      {PATTERN_DEFS.map((p) => (
                        <label key={p.id} className="flex items-center gap-1.5 text-[11px]">
                          <Checkbox
                            checked={config.patternEnabled[p.id]}
                            onCheckedChange={(v) =>
                              setConfig((c) => ({
                                ...c,
                                patternEnabled: { ...c.patternEnabled, [p.id]: !!v },
                              }))
                            }
                            data-testid={`cb-pat-${p.id}`}
                          />
                          <span className={directionTextClass(p.dir)}>{p.label}</span>
                        </label>
                      ))}
                    </div>
                  </>
                )}
              </div>

              {/* Channel detection settings */}
              <div className="space-y-2 border-t border-border pt-3">
                <div className="flex items-center justify-between">
                  <Label className="text-xs flex items-center gap-2">
                    <Checkbox
                      checked={config.channelsEnabled}
                      onCheckedChange={(v) => setConfig((c) => ({ ...c, channelsEnabled: !!v }))}
                      data-testid="cb-channels-enabled"
                    />
                    Detect Channels
                  </Label>
                </div>
                {config.channelsEnabled && (
                  <>
                    <div>
                      <div className="flex justify-between text-[10px] text-muted-foreground">
                        <span>Min R²</span>
                        <span>{config.channelMinR2.toFixed(2)}</span>
                      </div>
                      <Slider
                        value={[config.channelMinR2]}
                        min={0.2} max={0.95} step={0.05}
                        onValueChange={([v]) => setConfig((c) => ({ ...c, channelMinR2: v }))}
                      />
                    </div>
                    <div>
                      <div className="flex justify-between text-[10px] text-muted-foreground">
                        <span>Min containment</span>
                        <span>{(config.channelMinContainment * 100).toFixed(0)}%</span>
                      </div>
                      <Slider
                        value={[config.channelMinContainment]}
                        min={0.5} max={1} step={0.05}
                        onValueChange={([v]) => setConfig((c) => ({ ...c, channelMinContainment: v }))}
                      />
                    </div>
                    <div>
                      <div className="flex justify-between text-[10px] text-muted-foreground">
                        <span>Bandwidth (σ)</span>
                        <span>{config.channelStdevMult.toFixed(1)}</span>
                      </div>
                      <Slider
                        value={[config.channelStdevMult]}
                        min={1} max={3.5} step={0.25}
                        onValueChange={([v]) => setConfig((c) => ({ ...c, channelStdevMult: v }))}
                      />
                    </div>
                    <div>
                      <div className="flex justify-between text-[10px] text-muted-foreground">
                        <span>Max per ticker</span>
                        <span>{config.channelMaxChannels}</span>
                      </div>
                      <Slider
                        value={[config.channelMaxChannels]}
                        min={1} max={8} step={1}
                        onValueChange={([v]) => setConfig((c) => ({ ...c, channelMaxChannels: v }))}
                      />
                    </div>
                    <div className="space-y-1">
                      <Label className="text-[11px]">Channel types</Label>
                      {CHANNEL_TYPES.map((ct) => (
                        <label key={ct.id} className="flex items-center gap-1.5 text-[11px]">
                          <Checkbox
                            checked={config.channelTypes[ct.id]}
                            onCheckedChange={(v) =>
                              setConfig((c) => ({
                                ...c,
                                channelTypes: { ...c.channelTypes, [ct.id]: !!v },
                              }))
                            }
                          />
                          <span>{ct.label}</span>
                        </label>
                      ))}
                    </div>
                  </>
                )}
              </div>

              {/* Result filters */}
              <div className="space-y-2 border-t border-border pt-3">
                <Label className="text-xs">Result Filters</Label>
                <div>
                  <div className="flex justify-between text-[10px] text-muted-foreground">
                    <span>Min confidence</span>
                    <span>{config.minConfidence.toFixed(2)}</span>
                  </div>
                  <Slider
                    value={[config.minConfidence]}
                    min={0} max={1} step={0.05}
                    onValueChange={([v]) => setConfig((c) => ({ ...c, minConfidence: v }))}
                  />
                </div>
                <div className="grid grid-cols-2 gap-2 items-center">
                  <Label className="text-[10px]">Timeframe</Label>
                  <select
                    data-testid="pattern-timeframe"
                    className="h-7 text-xs bg-background border border-border rounded px-1"
                    value={config.timeframe ?? "daily"}
                    onChange={(e) => setConfig((c) => ({ ...c, timeframe: e.target.value as ScreenerConfig["timeframe"] }))}
                    title="Bars the pattern / channel detectors run on (ages are in these bars)"
                  >
                    <option value="daily">Daily</option>
                    <option value="weekly">Weekly</option>
                    <option value="monthly">Monthly</option>
                  </select>
                </div>
                <div className="grid grid-cols-2 gap-2 items-center">
                  <Label className="text-[10px]">Max age (bars)</Label>
                  <Input
                    type="number"
                    min={0}
                    value={config.maxAgeBars}
                    onChange={(e) =>
                      setConfig((c) => ({
                        ...c,
                        maxAgeBars: Math.max(0, Number(e.target.value) || 0),
                      }))
                    }
                    className="h-7 text-xs"
                  />
                </div>
                <div className="grid grid-cols-2 gap-2 items-center">
                  <Label className="text-[10px]">Direction</Label>
                  <Select
                    value={config.directionFilter}
                    onValueChange={(v) => setConfig((c) => ({ ...c, directionFilter: v }))}
                  >
                    <SelectTrigger className="h-7 text-xs">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="any">Any</SelectItem>
                      <SelectItem value="bull">Bullish only</SelectItem>
                      <SelectItem value="bear">Bearish only</SelectItem>
                      <SelectItem value="neutral">Neutral only</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              </div>

              <Button
                variant="outline"
                size="sm"
                className="w-full text-xs"
                onClick={() => setConfig({ ...DEFAULT_CONFIG })}
              >
                Reset to defaults
              </Button>
            </div>
          </CardContent>
        </Card>

        {/* Results panel */}
        <Card>
          <CardHeader className="py-2 px-3 flex flex-row items-center justify-between space-y-0">
            <CardTitle className="text-xs">
              Results · {sortedHits.length} hit{sortedHits.length === 1 ? "" : "s"}
              {isRunning && (
                <span className="ml-2 text-muted-foreground">
                  <Loader2 className="inline w-3 h-3 mr-1 animate-spin" />
                  {progress.done}/{progress.total}
                </span>
              )}
            </CardTitle>
            <div className="text-[11px] text-muted-foreground">
              {stats.ok} ok · {stats.sk} skipped · {stats.err} errors · {stats.totalHits} raw hits
              {stats.totalHits > 0 && stats.filteredHits < stats.totalHits && (
                <span className="ml-1 text-amber-400">
                  ({stats.totalHits - stats.filteredHits} filtered)
                </span>
              )}
            </div>
          </CardHeader>
          <CardContent className="p-0">
            {errorMessage && (
              <div className="px-3 py-2 text-xs text-rose-400 flex items-center gap-1">
                <AlertTriangle className="w-3 h-3" />
                {errorMessage}
              </div>
            )}
            <ColumnFilterBar cf={cf} shown={sortedHits.length} total={filteredHits.length} className="px-3 py-1 border-b border-border" />
            <ScrollArea className="h-[68vh]">
              <table className="w-full text-xs">
                <thead className="bg-muted/50 sticky top-0">
                  <tr className="text-left">
                    <th className="px-2 py-1.5 cursor-pointer" onClick={() => handleSort("ticker")}><span className="inline-flex items-center gap-0.5">Scope{sortIcon("ticker")}<ColumnFilterButton cf={cf} columnKey="ticker" rows={filteredHits} /></span></th>
                    <th className="px-2 py-1.5 cursor-pointer" onClick={() => handleSort("kind")}><span className="inline-flex items-center gap-0.5">Kind{sortIcon("kind")}<ColumnFilterButton cf={cf} columnKey="kind" rows={filteredHits} /></span></th>
                    <th className="px-2 py-1.5 cursor-pointer" onClick={() => handleSort("type")}><span className="inline-flex items-center gap-0.5">Type{sortIcon("type")}<ColumnFilterButton cf={cf} columnKey="type" rows={filteredHits} /></span></th>
                    <th className="px-2 py-1.5 cursor-pointer" onClick={() => handleSort("direction")}><span className="inline-flex items-center gap-0.5">Dir{sortIcon("direction")}<ColumnFilterButton cf={cf} columnKey="direction" rows={filteredHits} /></span></th>
                    <th className="px-2 py-1.5 text-right cursor-pointer" onClick={() => handleSort("confidence")}><span className="inline-flex items-center gap-0.5">Conf{sortIcon("confidence")}<ColumnFilterButton cf={cf} columnKey="confidence" rows={filteredHits} /></span></th>
                    <th className="px-2 py-1.5 text-right cursor-pointer" onClick={() => handleSort("r2")}><span className="inline-flex items-center gap-0.5">R²{sortIcon("r2")}<ColumnFilterButton cf={cf} columnKey="r2" rows={filteredHits} /></span></th>
                    <th className="px-2 py-1.5 text-right cursor-pointer" onClick={() => handleSort("touches")}><span className="inline-flex items-center gap-0.5">Touch{sortIcon("touches")}<ColumnFilterButton cf={cf} columnKey="touches" rows={filteredHits} /></span></th>
                    <th className="px-2 py-1.5 text-right cursor-pointer" onClick={() => handleSort("ageBars")}><span className="inline-flex items-center gap-0.5">Age{sortIcon("ageBars")}<ColumnFilterButton cf={cf} columnKey="ageBars" rows={filteredHits} /></span></th>
                    <th className="px-2 py-1.5 cursor-pointer" onClick={() => handleSort("endTime")}><span className="inline-flex items-center gap-0.5">End{sortIcon("endTime")}<ColumnFilterButton cf={cf} columnKey="endTime" rows={filteredHits} /></span></th>
                    <th className="px-2 py-1.5" />
                  </tr>
                </thead>
                <tbody>
                  {sortedHits.length === 0 && !isRunning && (
                    <tr>
                      <td colSpan={10} className="px-3 py-6 text-center text-muted-foreground">
                        {rows.length === 0
                          ? "Configure scope & press Run to scan."
                          : filteredHits.length > 0
                          ? "No rows match the column filters."
                          : stats.totalHits > 0
                          ? `No hits match the current filters. ${stats.totalHits} raw hits were found — try lowering Min confidence, raising Max age, or switching Direction to Any.`
                          : "No patterns or channels detected. Try lowering Min R² / Min touches or widening the scan window."}
                      </td>
                    </tr>
                  )}
                  {sortedHits.map((hit, idx) => (
                    <tr
                      key={`${hit.ticker}-${hit.kind}-${hit.type}-${hit.startTime}-${idx}`}
                      className="border-t border-border/50 hover:bg-muted/30"
                    >
                      <td className="px-2 py-1.5 font-mono text-amber-300">{hit.scope}</td>
                      <td className="px-2 py-1.5">
                        <Badge variant="outline" className="text-[9px] px-1 py-0">
                          {hit.kind === "pattern" ? "Pattern" : "Channel"}
                        </Badge>
                      </td>
                      <td className="px-2 py-1.5">{hit.label}</td>
                      <td className={`px-2 py-1.5 font-semibold ${directionTextClass(hit.direction)}`}>
                        {getDirectionLabel(hit.direction)}
                      </td>
                      <td className="px-2 py-1.5 text-right tabular-nums">
                        {(hit.confidence * 100).toFixed(0)}%
                      </td>
                      <td className="px-2 py-1.5 text-right tabular-nums">{hit.r2.toFixed(2)}</td>
                      <td className="px-2 py-1.5 text-right tabular-nums">{hit.touches || "—"}</td>
                      <td className="px-2 py-1.5 text-right tabular-nums">{hit.ageBars}</td>
                      <td className="px-2 py-1.5 tabular-nums text-muted-foreground">
                        {hit.endTime?.slice(0, 10)}
                      </td>
                      <td className="px-2 py-1.5">
                        <Button
                          size="sm"
                          variant="ghost"
                          className="h-6 px-1.5 text-[10px]"
                          onClick={() => handleChartNavigate(hit.ticker, hit)}
                        >
                          Chart <ExternalLink className="w-3 h-3" />
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {(stats.err > 0 || stats.sk > 0) && !isRunning && (
                <div className="border-t border-border px-3 py-2 text-[10px] text-muted-foreground space-y-0.5">
                  {rows
                    .filter((r) => r.status === "error")
                    .slice(0, 10)
                    .map((r) => (
                      <div key={r.ticker} className="text-rose-400/80">
                        err · {r.ticker}: {r.errorMsg}
                      </div>
                    ))}
                  {rows
                    .filter((r) => r.status === "skipped")
                    .slice(0, 5)
                    .map((r) => (
                      <div key={r.ticker}>
                        skip · {r.ticker}: {r.errorMsg}
                      </div>
                    ))}
                </div>
              )}
            </ScrollArea>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
