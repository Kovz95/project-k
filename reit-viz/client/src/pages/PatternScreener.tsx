// Reconstructed from recovered-bundle/PatternScreener-BVupFpw-.js on 2026-06-11
import { useState, useRef, useEffect, useMemo, useCallback } from "react";
import { CreateAlertButton } from "@/stock-alerts/viz/create-alert";
import { yieldMain } from "@/lib/yieldMain";
import { splitPairSymbol } from "@/lib/pairSymbol";
import { sendConfigToCharts } from "@/lib/chartIndicatorHandoff";
import { OpenInChartsButton } from "@/components/OpenInChartsButton";
import { useBasketScope, BasketScopeSelect, BasketPriceOnlyNote } from "@/components/BasketScopeSelect";
import { useBasketOutsiders } from "@/lib/basketMembers";
import { ClassificationFiltersWithSource } from "@/components/ClassificationFiltersWithSource";
import { useGlobalUniverse } from "@/lib/globalUniverse";
import { displaySymbolOf } from "@shared/priceSymbol";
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
import { AlertTriangle, ArrowUpDown, Loader2, ExternalLink } from "lucide-react";
import { ColHead } from "@/components/ColHead";
import { catalogIndex, headerOf, helpOf, type ColumnDef } from "@/lib/columns/types";
import { S as SquareIcon } from "@/lib/square";
import { P as PlayIcon } from "@/lib/play";
import { fetchWorkbookTickers } from "@/lib/fetchWorkbookTickers";
import { isBasketSymbol } from "@/lib/basketSymbol";
import { useBaskets } from "@/lib/baskets";
import { fetchWorkbookSeriesForTicker } from "@/lib/fetchWorkbookSeriesForTicker";
import {
  PATTERN_DEFS, buildPatternOptions, buildChannelOptions, loadPatternItem, scanPatternItem, passesHitFilters,
  type ScreenerConfig, type ScreenerHit, type PatternItemSource,
} from "@/lib/patternScreenEngine";
import { PagePresets } from "@/components/PagePresets";
import { useUniversePin } from "@/lib/universePin";
import { UniversePinBanner } from "@/components/UniversePinBanner";
import { AlertMeButton } from "@/components/AlertMeButton";
import DateInput from "@/components/DateInput";
import { cutLoadedItemAsOf } from "@/lib/patternScreenEngine";
import { useColumnFilters, type FilterColumn } from "@/lib/columnFilters";
import { ColumnFilterBar, ColumnFilterButton } from "@/components/ColumnFilter";
import { useRunResultsState } from "@/lib/runResultsState";
import { BacktestInUniversalButton } from "@/components/BacktestInUniversalButton";
import { PATTERN_SIGNALS } from "@/lib/universalHandoff";
import { pairKeyOf } from "@/lib/seedPane";
import { hasClassFilters as hasClfFilters } from "@/lib/classFilterCore";
import type { ScopeStart } from "@/lib/groupScope";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------
interface ChannelTypeDef {
  id: string;
  label: string;
}

interface ScreenerRow {
  ticker: string;
  scope: string;
  status: "pending" | "running" | "ok" | "skipped" | "error";
  hits: ScreenerHit[];
  best?: ScreenerHit;
  errorMsg?: string;
}

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------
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
// Helper functions
// ---------------------------------------------------------------------------
function getDirectionLabel(dir: number): string {
  return dir === 1 ? "Bull" : dir === -1 ? "Bear" : "Neutral";
}

function directionTextClass(dir: number): string {
  return dir === 1 ? "text-emerald-400" : dir === -1 ? "text-rose-400" : "text-amber-300";
}

// Column catalog (docs/plain-english-headers-plan.md §E10): ONE source for the
// header text, hover definition and column-filter label. Keys are the persisted
// sort / filter keys (sortColumn, pattern-screener) and never change.
const PS_DEFS: ColumnDef[] = [
  { key: "ticker", header: "Ticker", help: { does: "Symbol, pair ratio (A/B) or basket scanned." } },
  { key: "kind", header: "Kind", help: { does: "Pattern = a chart pattern (triangle, wedge, double top, flag …). Channel = a linear-regression price channel." } },
  { key: "type", header: "Type", help: { does: "Which pattern or channel was found." } },
  { key: "direction", header: "Bias",
    help: { does: "Patterns: the direction the pattern usually breaks (Bull / Bear / Neutral). Channels: the channel's slope (rising = Bull, falling = Bear, flat = Neutral).", read: "The Direction filter above works on this." } },
  { key: "confidence", header: "Confidence %", unit: "%",
    help: { does: "Patterns: the detector's confidence that the shape is a clean example. Channels: fit × share of closes inside the bands (R² × containment).", read: "Min confidence filters on this; the table sorts on it by default." } },
  { key: "r2", header: "Fit (R²)",
    help: { does: "Channels: R² of the regression line through the closes (0–1; 1 = a perfect straight line).", note: "Patterns do not report a separate fit, so pattern rows show —." } },
  { key: "touches", header: "Touches",
    help: { does: "Patterns: pivot points the detector marked on the pattern (or its line count when it marks none). Channels: bars whose high or low came within a quarter of the band width of the upper or lower band." } },
  { key: "ageBars", header: "Bars since end", unit: "bars",
    help: { does: "Bars between the pattern's last bar and the latest bar.", read: "0 = it ends on the latest bar (still live). Max age filters on this." } },
  { key: "endTime", header: "Pattern end", help: { does: "Date of the pattern's or channel's last bar." } },
];
const PS_COL = catalogIndex(PS_DEFS);
const psH = (k: string) => headerOf(PS_COL[k], undefined);

// Column filters for the results table (Confidence is a 0–1 fraction shown as % → ×100).
const HIT_COLUMNS: FilterColumn<ScreenerHit>[] = [
  { key: "ticker", type: "text", label: psH("ticker"), get: (h) => h.scope },
  { key: "kind", type: "cat", label: psH("kind"), get: (h) => (h.kind === "pattern" ? "Pattern" : "Channel") },
  { key: "type", type: "cat", label: psH("type"), get: (h) => h.label },
  { key: "direction", type: "cat", label: psH("direction"), get: (h) => getDirectionLabel(h.direction) },
  { key: "confidence", type: "num", label: psH("confidence"), get: (h) => (Number.isFinite(h.confidence) ? Math.round(h.confidence * 100) : null) },
  { key: "r2", type: "num", label: psH("r2"), get: (h) => h.r2 },
  { key: "touches", type: "num", label: psH("touches"), get: (h) => (h.touches ? h.touches : null) },
  { key: "ageBars", type: "num", label: psH("ageBars"), get: (h) => h.ageBars },
  { key: "endTime", type: "date", label: psH("endTime"), get: (h) => h.endTime?.slice(0, 10) || null },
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

  const pairComboHook = usePairComboPicker(allTickers.map((t: { ticker: string }) => t.ticker), scope === "pairCombo", "ps-pc");

  // Classification-filter + manual-ticker state for the universe scope
  const [clfFilters, setClfFilters] = useState<ClassFilters>(() => emptyClassFilters());
  const [clfSearch, setClfSearch] = useState("");
  const [clfManualTickers, setClfManualTickers] = useState<Set<string>>(new Set());
  const [clfSource, setClfSource] = useState("workbook");
  // Blank start on Global (docs/global-blank-start-plan.md); a chosen basket counts as a pick.
  const [clfStart, setClfStart] = useState<ScopeStart>("all");
  const { metas: globalMetas } = useGlobalUniverse();
  const clfPool = useMemo(() => (clfSource === "global" ? globalMetas : (allTickers as any[])), [clfSource, globalMetas, allTickers]);
  const geo = useGeoFilter(clfPool, "ps-clf-geo");
  const basketScope = useBasketScope("reit-viz:basket-scope:pattern-screener");
  const universePin = useUniversePin();
  const basketOutside = useBasketOutsiders(basketScope.members, allTickers, clfPool);
  const basketExtras = useMemo(
    () => geo.filterByGeo(applyClassFilters(basketOutside as any[], clfFilters, clfSearch, new Set())),
    [basketOutside, clfFilters, clfSearch, geo.filterByGeo]
  );
  // Universe scope under the live definition (filters, geo, basket, outsiders).
  const liveUniverseTickers = useMemo(
    () => [
      ...geo.filterByGeo(applyClassFilters(clfPool, clfFilters, clfSearch, clfManualTickers, { blank: clfSource === "global" && clfStart === "blank" && !basketScope.members, geoActive: geo.hasActiveGeo }))
        .filter((t: any) => basketScope.inScope(t.ticker) || (!!t.fdsTicker && basketScope.inScope(t.fdsTicker))),
      ...basketExtras,
    ],
    [clfPool, clfSource, clfStart, clfFilters, clfSearch, clfManualTickers, geo.filterByGeo, geo.hasActiveGeo, basketScope.members, basketScope.inScope, basketExtras]
  );
  // Broadest rows before narrowing: a template's exact saved list picks from these (lib/universePin).
  const universePool = useMemo(() => [...clfPool, ...(basketOutside as any[])], [clfPool, basketOutside]);
  const universeFilteredTickers = useMemo(
    () => (universePin.exact ? universePin.pick(universePool, (t: any) => t.ticker) : liveUniverseTickers),
    [universePin.exact, universePin.pick, universePool, liveUniverseTickers],
  );
  const liveUniverseTickerList = useMemo(() => liveUniverseTickers.map((t: any) => t.ticker as string), [liveUniverseTickers]);
  const universePoolTickers = useMemo(() => universePool.map((t: any) => t.ticker as string), [universePool]);

  // Restored from localStorage on mount; persisted whole (every ScreenerHit
  // field, geom included — the Charts hand-off seeds from it) once per run.
  const { results: rows, setResults: setRows, persistResults } =
    useRunResultsState<ScreenerRow>("pattern-screener:rows", (r) => r);
  const [isRunning, setIsRunning] = useState(false);
  // "As of": detect on the bars up to this date (what the screen showed that day). Empty = today.
  const [asOf, setAsOf] = useState("");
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
        { key: singleTicker, label: singleTicker, source: { kind: "ticker", ticker: singleTicker } as PatternItemSource },
      ];
    }
    if (scope === "universe") {
      return universeFilteredTickers.map((t: any) => ({ key: t.ticker, label: displaySymbolOf(t), source: { kind: "ticker", ticker: t.ticker } as PatternItemSource }));
    }
    if (scope === "pair") {
      if (!pairTickerA || !pairTickerB) return [];
      const pairKey = `${pairTickerA}/${pairTickerB}`;
      return [
        { key: pairKey, label: pairKey, source: { kind: "pair", a: pairTickerA, b: pairTickerB } as PatternItemSource },
      ];
    }
    if (scope === "pairCombo") {
      return pairComboHook.pairs.map((pair: any) => ({ key: pair.label, label: pair.label, source: { kind: "pair", a: pair.a, b: pair.b } as PatternItemSource }));
    }
    if (scope === "basket") {
      const basket = baskets.find((b: any) => b.id === selectedBasketId);
      if (!basket) return [];
      return [
        {
          key: `BASKET:${basket.name}`,
          label: `Basket: ${basket.name}`,
          source: { kind: "basket", basket: { id: basket.id, name: basket.name, tickers: basket.tickers ?? [], weighting: basket.weighting, rebalance: basket.rebalance } } as PatternItemSource,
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
          const loaded = cutLoadedItemAsOf(await loadPatternItem(item.source), asOf);
          const res = scanPatternItem(item.key, item.label, loaded, config, patternOpts, channelOpts);
          if (res.status === "skipped") {
            setRows((prev) => {
              const next = prev.slice();
              if (next[i]) next[i] = { ...next[i], status: "skipped", errorMsg: res.reason };
              return next;
            });
            continue; // next item (a `return` here ended this lane early)
          }
          const hits = res.hits;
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
  }, [workItems, config, asOf]);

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
        if (!passesHitFilters(hit, config)) continue;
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
    asOf,
    colFilters: cf.filters,
    universePin: universePin.serialize(),
  }), [universePin.serialize, scope, displayMode, config, asOf, singleTicker, pairTickerA, pairTickerB, selectedBasketId, pairComboHook.serialize, clfFilters, clfSearch, clfManualTickers, geo.state.nations, geo.state.exchanges, basketScope.basketId, sortColumn, sortDir, cf.filters]);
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
    if (typeof s.asOf === "string") setAsOf(s.asOf);
    if (s.colFilters !== undefined) cf.setAll(s.colFilters);
    if ("universePin" in s) universePin.hydrate(s.universePin);
  }, [pairComboHook.hydrate, geo.setNations, geo.setExchanges, basketScope.setBasketId, cf.setAll, universePin.hydrate]);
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
      // Missing values (e.g. pattern rows' R²) sort last in either direction.
      const na = va == null, nb = vb == null;
      if (na || nb) return na && nb ? 0 : na ? 1 : -1;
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


  const stats = useMemo(() => {
    const ok = rows.filter((r) => r.status === "ok").length;
    const err = rows.filter((r) => r.status === "error").length;
    const sk = rows.filter((r) => r.status === "skipped").length;
    const totalHits = rows.reduce((s, r) => s + r.hits.length, 0);
    const filteredHitsCount = filteredHits.length;
    return { ok, err, sk, totalHits, filteredHits: filteredHitsCount };
  }, [rows, filteredHits]);

  // Plain chart symbol for the "open in Charts" icon: basket display keys
  // (BASKET:<name>) resolve to BASKET:<id>; pairs stay "A/B" (same as
  // handleChartNavigate's research-view ticker).
  const chartSymbolOf = (ticker: string): string => {
    const toId = (t: string) => {
      if (!/^BASKET:/i.test(t)) return t;
      const token = t.slice("BASKET:".length);
      const b = baskets.find((x: any) => x.id === token) ?? baskets.find((x: any) => x.name === token);
      return b ? `BASKET:${b.id}` : t;
    };
    const legs = ticker.includes("/") ? splitPairSymbol(ticker) : null;
    return legs ? `${toId(legs[0])}/${toId(legs[1])}` : toId(ticker);
  };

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
          broken: !!g.dashed, futureBars: 1, metric: legs ? "ratio" : "close", pair: legs ? pairKeyOf(legs[0], legs[1]) : undefined, hidden: false,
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
          <BacktestInUniversalButton signalIds={PATTERN_SIGNALS} from="Pattern Screener" testId="pattern-backtest-universal" barMode={config.timeframe}
            title="Backtest chart-pattern breakouts in the Universal Hit-Rate screener. Universal uses a different pattern detector from this page's (18 patterns, walk-forward), so the patterns it finds will differ" />
          <PagePresets
            storageKey="reit-viz:pattern-screener:presets"
            capture={() => {
              // Detector config (flat, as older templates) + how the universe was defined.
              const ws = serializeWorkspace() as any;
              const scopeDef = {
                scope: ws.scope, singleTicker: ws.singleTicker, pairTickerA: ws.pairTickerA, pairTickerB: ws.pairTickerB,
                selectedBasketId: ws.selectedBasketId, pairCombo: ws.pairCombo, clfFilters: ws.clfFilters, clfSearch: ws.clfSearch,
                clfManualTickers: ws.clfManualTickers, geoNations: ws.geoNations, geoExchanges: ws.geoExchanges, basketScopeId: ws.basketScopeId,
              };
              return { ...config, colFilters: cf.filters, scopeDef };
            }}
            apply={(cfg) => {
              const { colFilters, scopeDef, ...rest } = (cfg ?? {}) as any;
              setConfig((prev) => ({ ...prev, ...rest }));
              if (colFilters !== undefined) cf.setAll(colFilters);
              // Older templates have no scopeDef: leave the current universe alone.
              if (scopeDef && typeof scopeDef === "object") restoreWorkspace(scopeDef);
            }}
            testIdPrefix="pattern-presets"
            // Saved list = the Universe scope's names; applying it exact switches to that scope.
            universe={() => (scope === "universe" ? universeFilteredTickers.map((t: any) => t.ticker) : null)}
            pin={{ ...universePin, use: (n, u, m) => { universePin.use(n, u, m); if (m === "exact") setScope("universe"); } }}
          />
          <AlertMeButton
            screenId="pattern-screener"
            route="/pattern-screener"
            presetKey="reit-viz:pattern-screener:presets"
            defaultName={`Patterns · ${scope === "basket" ? "basket" : scope === "universe" ? `${workItems.length} names` : workItems[0]?.label ?? scope}`}
            getSpec={() => workItems.length === 0 || asOf
              ? { error: workItems.length === 0 ? "No items in the selected scope." : "Clear the as-of date first — a nightly alert runs on each night's data." }
              : {
                  spec: { items: workItems.map((w: any) => ({ key: w.key, label: w.label, source: w.source })), config, displayMode },
                  summary: `Every night: run the pattern + channel detectors on these ${workItems.length} item${workItems.length === 1 ? "" : "s"} and report new hits (confidence ≥ ${Math.round(config.minConfidence * 100)}%, ${config.directionFilter === "any" ? "any direction" : config.directionFilter}).`,
                }}
            getConfig={() => ({ ...config, colFilters: cf.filters })}
            testIdPrefix="pattern-alert"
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

      {/* minmax(0,1fr): the results table scrolls in its own box instead of widening the page. */}
      <div className="grid grid-cols-1 lg:grid-cols-[360px_minmax(0,1fr)] gap-4">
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
                  source={clfSource}
                  onSourceChange={setClfSource}
                  start={clfStart}
                  onStartChange={setClfStart}
                  blank={clfSource === "global" && clfStart === "blank" && !basketScope.members && !hasClfFilters(clfFilters) && !clfSearch && clfManualTickers.size === 0 && !geo.hasActiveGeo}
                  extraFilters={
                    <>
                      {geo.geoFilterUI}
                      <BasketScopeSelect scope={basketScope} className="h-6 w-[140px] text-[10px] font-mono" />
                      <BasketPriceOnlyNote scope={basketScope} count={basketExtras.length} />
                    </>
                  }
                />
                <div className="text-[11px] text-muted-foreground">
                  {universeFilteredTickers.length} tickers selected
                </div>
                {universePin.state && (
                  <UniversePinBanner pin={universePin} liveTickers={liveUniverseTickerList} available={universePoolTickers} testIdPrefix="pattern-pin" />
                )}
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
                  <Label className="text-[10px]" title="Detect on the bars up to this date, so the screen shows what it showed that day. Empty = today.">As of</Label>
                  <div className="flex items-center gap-1">
                    <DateInput className="h-7 text-xs px-1.5 flex-1" value={asOf} onChange={(v) => setAsOf(v || "")} data-testid="pattern-asof" />
                    {asOf && (<button type="button" className="text-[10px] text-muted-foreground hover:text-foreground" onClick={() => setAsOf("")} title="Back to today" data-testid="pattern-asof-clear">Latest</button>)}
                  </div>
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
        <Card className="min-w-0">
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
            {/* A plain scroll box (both axes): Radix ScrollArea hides sideways overflow, which clipped the right-hand columns. */}
            <div className="h-[68vh] overflow-auto" data-testid="pattern-screener-results-scroll">
              <table className="w-full text-xs">
                <thead className="sticky top-0 z-20 bg-card [&_th]:bg-card">
                  <tr className="text-left">
                    {(["ticker", "kind", "type", "direction", "confidence", "r2", "touches", "ageBars", "endTime"] as const).map((k) => {
                      const right = k === "confidence" || k === "r2" || k === "touches" || k === "ageBars";
                      return (
                        <th key={k} data-col={k} className={`px-2 py-1.5 align-bottom ${right ? "text-right" : ""}`}>
                          <ColHead label={psH(k)} col={k} hint={helpOf(PS_COL[k], undefined)} align={right ? "right" : "left"}
                            active={sortColumn === k} dir={sortDir} onSort={() => handleSort(k)}
                            filter={<ColumnFilterButton cf={cf} columnKey={k} rows={filteredHits} />} />
                        </th>
                      );
                    })}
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
                      <td className="px-2 py-1.5 font-mono text-amber-300 whitespace-nowrap">
                        {hit.scope}
                        <OpenInChartsButton ticker={chartSymbolOf(hit.ticker)} source="Pattern Screener" testId={`pattern-open-charts-${hit.ticker}`} className="ml-1.5" />
                        <CreateAlertButton prefill={{ symbol: chartSymbolOf(hit.ticker), from: "Pattern Screener" }} className="ml-1.5" testId={`pattern-create-alert-${hit.ticker}`} />
                      </td>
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
                      <td className="px-2 py-1.5 text-right tabular-nums">{hit.r2 != null ? hit.r2.toFixed(2) : "—"}</td>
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
                      <div key={r.ticker} className="text-rose-400 dark:text-rose-400/85">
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
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
