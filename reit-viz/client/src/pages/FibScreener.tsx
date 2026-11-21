// Fibonacci Analysis Screener — for every ticker (or pair ratio) in scope,
// finds the dominant swing over a lookback window, computes the full fib
// ladder (retracements 0…1 + extensions 1.272/1.618/2.618 projected in the
// trend direction), and shows how close price is to its nearest level plus
// how that level has historically behaved (touches, bounce rate, holds).
// Screen for names sitting on a fib level or bouncing off one.

import { usePersistedExpanded } from "@/lib/usePersistedExpanded";
import { useState, useEffect, useMemo, useRef, useCallback } from "react";
import { fetchWorkbookTickers, type TickerMeta } from "@/lib/fetchWorkbookTickers";
import { fetchTickerOHLCV } from "@/lib/fetchTickerOHLCV";
import { DATE_PRESETS, getDateRangeFromPreset, sliceDateRange, dateRangeAsOf } from "@/lib/datePresets";
import DateInput from "@/components/DateInput";
import { fetchGlobalDates } from "@/lib/fetchGlobalDates";
import { g as getYahooPairsRatio } from "@/lib/yahooPairsRatio";
import { weeklyDownsample } from "@/lib/weeklyDownsample";
import { sendConfigToCharts } from "@/lib/chartIndicatorHandoff";
import { OpenInChartsButton } from "@/components/OpenInChartsButton";
import { navigateToPairs } from "@/lib/navigateToPairs";
import { useWorkspaceState } from "@/lib/workspaceState";
import { useWorkspaceTab } from "@/lib/workspaceContext";
import { useUniverse } from "@/lib/universeContext";
import { useGroupScope } from "@/lib/useGroupScope";
import { inSelection, type ScopeRow } from "@/lib/groupScope";
import { GroupScopeControl } from "@/components/GroupScopeControl";
import { Hinted } from "@/components/Hinted";
import { TableWindow, SpacerRow } from "@/components/TableWindow";
import { SkippedNames } from "@/components/SkippedNames";
import { forEachBounded, pairCountOf, pairsOf, scopeTargets, sessionRows } from "@/lib/boundedRun";
import { useTableSort, SortHeader } from "@/lib/useTableSort";
import { ColHead } from "@/components/ColHead";
import { catalogIndex, headerOf, helpOf, type ColumnDef } from "@/lib/columns/types";
import { useBasketScope, BasketScopeSelect, BasketPriceOnlyNote } from "@/components/BasketScopeSelect";
import { useBasketOutsiders } from "@/lib/basketMembers";
import { PagePresets } from "@/components/PagePresets";
import { useUniversePin } from "@/lib/universePin";
import { UniversePinBanner } from "@/components/UniversePinBanner";
import { useColumnFilters, type FilterColumn } from "@/lib/columnFilters";
import { ColumnFilterBar, ColumnFilterButton } from "@/components/ColumnFilter";
import { PairSeriesDetailOverlay } from "@/components/pairs/PairDetailCharts";
import { computeFibAnalysis, type FibConfig } from "@/lib/fibAnalysis";
import { fibScanItem, fibDisplayRow, MIN_BARS, type FibRowLevel, type FibRow, type FibDisplayRow, type ScanTarget, type FibFreq } from "@/lib/fibScreenEngine";
import { AlertMeButton } from "@/components/AlertMeButton";
import { pairKeyOf } from "@/lib/seedPane";
import MetricChangeControl from "@/components/MetricChangeControl";
import { primeSignalMetric } from "@/lib/signalSeries";
import { normalizeMetricParam, isPriceMetric } from "@shared/metricChange";

// ─── Types ───────────────────────────────────────────────────────────────────

type ScanMode = "tickers" | "pairs";
type LevelKind = "all" | "retracement" | "extension";

/** FibLevelInfo minus the touch array (rows are workspace-persisted). */



interface SkippedEntry { ticker: string; reason: string; }

/** Fib rows kept in the session copy (each carries its full ladder). */
const MAX_SESSION_ROWS = 1000;

const FREQS: Array<{ key: FibFreq; label: string }> = [
  { key: "daily", label: "Daily" },
  { key: "weekly", label: "Weekly" },
  { key: "monthly", label: "Monthly" },
];

// Column catalog (docs/plain-english-headers-plan.md §E5): ONE source for the
// header text, hover definition and column-filter label. Keys are the persisted
// sort / filter keys (fib, fib-screener) and never change; CSV headers stay as-is.
interface FibCtx { tolPct: number; bouncePct: number; lookahead: number; holdBars: number; recentBars: number }
const FIB_DEFS: ColumnDef<FibCtx>[] = [
  { key: "ticker", header: "Ticker", help: { does: "Symbol, or A/B for a pair ratio. Click a pair to open its detail with the fib lines." } },
  { key: "swingHighDate", header: "Swing end date",
    help: { does: "The dominant swing in the lookback window, shown start → end: ↑ = low then high (an up-swing), ↓ = high then low. The fib ladder is drawn on this swing.", read: "Sorts and filters on the swing's END date (the later extreme)." } },
  { key: "nearestRatio", header: "Nearest fib level",
    help: { does: "The fib ratio closest to the last close, with its price.", read: "R = retracement (0 to 1 of the swing, measured back from the later extreme). X = extension (1.272 / 1.618 / 2.618, projected past it in the trend direction)." } },
  { key: "distancePct", header: "Price vs level %", unit: "%",
    help: { does: "(Last close − level) ÷ level × 100.", read: "Positive = price is above the level; negative = below." } },
  { key: "absDist", header: "Distance from level (abs) %", unit: "%",
    help: { does: "Size of the gap between the last close and the nearest level, ignoring direction.", read: "Sort ascending to find names sitting on a level." } },
  { key: "touchCount", header: "Touches",
    help: (c) => ({ does: `Visits to the level in the lookback: a bar whose close, high or low came within ${c.tolPct}% of it starts a touch.`, read: "A run of consecutive bars near the level counts as one touch, measured from its first bar." }) },
  { key: "bounceReverseRate", header: "% touches reversed", unit: "%",
    help: (c) => ({ does: `Share of touches followed, within ${c.lookahead} bars, by a close at least ${c.bouncePct}% away from the level on the side price came from (above it for support, below it for resistance).` }) },
  { key: "avgBounce", header: "Avg bounce %", unit: "%",
    help: (c) => ({ does: `Average of the largest move away from the level (close vs level) within ${c.lookahead} bars after each touch.`, read: "Touches where price went through the level count as negative moves, so levels that often break show a low or negative average." }) },
  { key: "holdRate", header: "% touches held", unit: "%",
    help: (c) => ({ does: `Share of touches with no close beyond the level (by more than ${c.tolPct}%) over the next ${c.holdBars} bars.` }) },
  { key: "lastTouchDate", header: "Last touch", help: { does: "Date of the most recent bar that touched the level (the last bar of the latest touch)." } },
  { key: "recentBounce", header: "Bounced recently",
    help: (c) => ({ does: `The level had a touch that reversed (see % touches reversed) within the last ${c.recentBars} bars.`, read: `A reversal needs ${c.lookahead} later bars to confirm, so a touch in the last few bars may not qualify yet.` }) },
  { key: "compositeScore", header: "Level strength (0–1)",
    help: { does: "0.3 × touches (capped at 10) + 0.3 × % touches reversed + 0.2 × % touches held + 0.2 × recency (1 = last touched on the As of date, or today when As of is empty; 0 = a year or more before it).", read: "Higher = a level price has respected more often and more recently." } },
  // Expanded ladder (display only).
  { key: "ladder.level", header: "Level", help: { does: "Fib ratio: R = retracement, X = extension. ⤾ = bounced recently." } },
  { key: "ladder.price", header: "Price", help: { does: "Price of this fib level." } },
];
const FIB_COL = catalogIndex(FIB_DEFS);
const fibH = (k: string) => headerOf(FIB_COL[k], {} as FibCtx);

// Column filters — values in DISPLAYED units (rates shown as %, so ×100).
const FIB_COLUMNS: FilterColumn<FibDisplayRow>[] = [
  { key: "ticker", type: "text", label: fibH("ticker"), get: (r) => r.key },
  { key: "swingHighDate", type: "date", label: fibH("swingHighDate"), get: (r) => (r.swingDirection === "up" ? r.swingHighDate : r.swingLowDate) },
  { key: "nearestRatio", type: "num", label: fibH("nearestRatio"), get: (r) => r.nearest.ratio },
  { key: "distancePct", type: "num", label: fibH("distancePct"), get: (r) => r.nearest.distancePct },
  { key: "absDist", type: "num", label: fibH("absDist"), get: (r) => r.absDist },
  { key: "touchCount", type: "num", label: fibH("touchCount"), get: (r) => r.nearest.touchCount },
  { key: "bounceReverseRate", type: "num", label: fibH("bounceReverseRate"), get: (r) => r.nearest.bounceReverseRate * 100 },
  { key: "avgBounce", type: "num", label: fibH("avgBounce"), get: (r) => r.nearest.avgBounceMagnitudePct },
  { key: "holdRate", type: "num", label: fibH("holdRate"), get: (r) => r.nearest.holdRate * 100 },
  { key: "lastTouchDate", type: "date", label: fibH("lastTouchDate"), get: (r) => r.nearest.lastTouchDate },
  { key: "recentBounce", type: "bool", label: fibH("recentBounce"), get: (r) => r.nearest.recentBounce },
  { key: "compositeScore", type: "num", label: fibH("compositeScore"), get: (r) => r.nearest.compositeScore },
];

const fmtRatio = (r: number) => (r === 0 || r === 1 ? r.toFixed(0) : String(r));
const shortDate = (d: string) => (d && d.length >= 10 ? d.slice(2) : d);

// ─── Component ───────────────────────────────────────────────────────────────

export default function FibScreener() {
  const { universeTickers } = useUniverse();
  const [allTickers, setAllTickers] = useState<TickerMeta[]>([]);
  useEffect(() => { fetchWorkbookTickers().then(setAllTickers).catch(() => {}); }, []);

  // ── Scope: universe → group (source, levels, geo, typed) → search → basket
  const [search, setSearch] = useState("");
  const universeNarrowed = useMemo(
    () => (universeTickers ? allTickers.filter((t) => universeTickers.has(t.ticker)) : allTickers),
    [allTickers, universeTickers],
  );
  const group = useGroupScope(universeNarrowed as ScopeRow[], "fib");
  const basketScope = useBasketScope("reit-viz:basket-scope:fib");
  const universePin = useUniversePin();
  const basketOutside = useBasketOutsiders(basketScope.members, allTickers, group.pool);
  const basketExtras = useMemo(() => inSelection(basketOutside, group.selection), [basketOutside, group.selection]);
  // Scan names under the live definition (group, basket, search, outsiders); pairs mode pairs these legs.
  const liveScanPool = useMemo(
    () => scopeTargets(group.rowsWithBasket(!!basketScope.members), { inScope: basketScope.inScope, manual: group.manual, search, extras: basketExtras }),
    [group.members, group.rowsWithBasket, group.manual, search, basketScope.members, basketExtras],
  );
  // Broadest names (whole group pool + basket outsiders): a template's exact saved list picks from these.
  const fullPool = useMemo(
    () => scopeTargets(group.pool, { inScope: () => true, manual: new Set<string>(), extras: basketOutside }),
    [group.pool, basketOutside],
  );
  const scanPool = useMemo(
    () => (universePin.exact ? universePin.pick(fullPool, (t) => t.ticker) : liveScanPool),
    [universePin.exact, universePin.pick, fullPool, liveScanPool],
  );
  const liveScanTickers = useMemo(() => liveScanPool.map((t) => t.ticker), [liveScanPool]);
  const fullPoolTickers = useMemo(() => fullPool.map((t) => t.ticker), [fullPool]);

  // ── Scan config
  const [mode, setMode] = useState<ScanMode>("tickers");
  const [freq, setFreq] = useState<FibFreq>("daily");
  const [datePreset, setDatePreset] = useState("5y");
  const [lookbackBars, setLookbackBars] = useState(252);
  const [tolPct, setTolPct] = useState(0.5);          // UI %, /100 for engine
  const [bounceThreshPct, setBounceThreshPct] = useState(1.5); // UI %, /100
  const [bounceLookahead, setBounceLookahead] = useState(5);
  const [holdBars, setHoldBars] = useState(5);
  const [recentBounceBars, setRecentBounceBars] = useState(10);
  // Fib on a metric (P12): "close" = price. Pairs keep their ratio.
  const [fibMetric, setFibMetric] = useState<string>("close");
  const metricSel = isPriceMetric(fibMetric) || mode === "pairs" ? null : fibMetric;
  /** The metric the shown rows were found on (null = price). */
  const [ranMetric, setRanMetric] = useState<string | null>(null);
  const runTokenRef = useRef(0);

  // ── Post-scan display filters (no re-run needed)
  const [maxAbsDistPct, setMaxAbsDistPct] = useState(3);
  const [minTouchesFilter, setMinTouchesFilter] = useState(0);
  const [onlyRecentBounces, setOnlyRecentBounces] = useState(false);
  const [levelKind, setLevelKind] = useState<LevelKind>("all");

  // ── Run state
  const [running, setRunning] = useState(false);
  // "As of": scan the preset's span ending on this date (what the screen showed that day). Empty = today.
  const [asOf, setAsOf] = useState("");
  const [progress, setProgress] = useState({ current: 0, total: 0 });
  const [results, setResults] = useState<FibRow[]>([]);
  const [skipped, setSkipped] = useState<SkippedEntry[]>([]);
  const cancelRef = useRef(false);

  // ── Scan targets
  const pairLegs = useMemo(
    () => (mode === "pairs" ? [...new Set(scanPool.map((t) => t.ticker))].sort() : []),
    [mode, scanPool],
  );
  // Pairs grow with the square, so the list is walked at run time, never built on a filter click.
  const targetCount = mode === "tickers" ? scanPool.length : pairCountOf(pairLegs.length);
  const iterTargets = useCallback(function* (): Generator<ScanTarget> {
    if (mode === "tickers") {
      for (const t of scanPool) yield { key: t.ticker, ticker: t.ticker, name: t.name || t.ticker };
      return;
    }
    for (const [a, b] of pairsOf(pairLegs)) yield { key: `${a}/${b}`, ticker: `${a}/${b}`, name: `${a}/${b}`, pairA: a, pairB: b };
  }, [mode, scanPool, pairLegs]);

  const cf = useColumnFilters(FIB_COLUMNS, { persistKey: "fib-screener" });

  // ── Persistence (config + results)
  const serializeState = useCallback(
    () => ({
      groupScope: group.serialize(),
      search,
      mode, freq, datePreset, asOf, lookbackBars,
      tolPct, bounceThreshPct, bounceLookahead, holdBars, recentBounceBars,
      maxAbsDistPct, minTouchesFilter, onlyRecentBounces, levelKind,
      ...(isPriceMetric(fibMetric) ? {} : { fibMetric }), ...(ranMetric ? { ranMetric } : {}),
      colFilters: cf.filters,
      rows: sessionRows(results, MAX_SESSION_ROWS),
      skipped,
      universePin: universePin.serialize(),
    }),
    [universePin.serialize, group.serialize, search, mode, freq, datePreset, asOf, lookbackBars, tolPct,
     bounceThreshPct, bounceLookahead, holdBars, recentBounceBars, maxAbsDistPct,
     minTouchesFilter, onlyRecentBounces, levelKind, fibMetric, ranMetric, cf.filters, results, skipped],
  );
  const hydrateState = useCallback((state: any) => {
    if (!state || typeof state !== "object") return;
    if (state.groupScope) group.hydrate(state.groupScope);
    // State saved before the group scope: always the workbook.
    else if (state.classFiltersSer) group.hydrate({ source: "workbook", filters: state.classFiltersSer, manual: Array.isArray(state.manualTickers) ? state.manualTickers.filter((t: any) => typeof t === "string") : [] });
    if (typeof state.search === "string") setSearch(state.search);
    if (state.mode === "tickers" || state.mode === "pairs") setMode(state.mode);
    if (state.freq === "daily" || state.freq === "weekly" || state.freq === "monthly") setFreq(state.freq);
    setFibMetric(normalizeMetricParam(state.fibMetric));
    setRanMetric(typeof state.ranMetric === "string" && !isPriceMetric(state.ranMetric) ? state.ranMetric : null);
    if (typeof state.datePreset === "string" && DATE_PRESETS.some((p) => p.key === state.datePreset)) setDatePreset(state.datePreset);
    if (typeof state.asOf === "string") setAsOf(state.asOf);
    const num = (v: any) => typeof v === "number" && Number.isFinite(v);
    if (num(state.lookbackBars) && state.lookbackBars >= 10) setLookbackBars(state.lookbackBars);
    if (num(state.tolPct) && state.tolPct > 0) setTolPct(state.tolPct);
    if (num(state.bounceThreshPct) && state.bounceThreshPct > 0) setBounceThreshPct(state.bounceThreshPct);
    if (num(state.bounceLookahead) && state.bounceLookahead >= 1) setBounceLookahead(state.bounceLookahead);
    if (num(state.holdBars) && state.holdBars >= 1) setHoldBars(state.holdBars);
    if (num(state.recentBounceBars) && state.recentBounceBars >= 1) setRecentBounceBars(state.recentBounceBars);
    if (num(state.maxAbsDistPct) && state.maxAbsDistPct > 0) setMaxAbsDistPct(state.maxAbsDistPct);
    if (num(state.minTouchesFilter) && state.minTouchesFilter >= 0) setMinTouchesFilter(state.minTouchesFilter);
    if (typeof state.onlyRecentBounces === "boolean") setOnlyRecentBounces(state.onlyRecentBounces);
    if (state.levelKind === "all" || state.levelKind === "retracement" || state.levelKind === "extension") setLevelKind(state.levelKind);
    if (Array.isArray(state.rows)) setResults(state.rows);
    if (Array.isArray(state.skipped)) setSkipped(state.skipped);
    if (state.colFilters !== undefined) cf.setAll(state.colFilters);
    if ("universePin" in state) universePin.hydrate(state.universePin);
  }, [cf.setAll, group.hydrate, universePin.hydrate]);
  useWorkspaceState("fib-analysis", serializeState, hydrateState);

  // ── Run
  const handleStop = useCallback(() => { cancelRef.current = true; }, []);
  const handleRun = useCallback(async () => {
    if (targetCount === 0) return;
    cancelRef.current = false;
    setRunning(true);
    setResults([]);
    setSkipped([]);
    setProgress({ current: 0, total: targetCount });
    const dateRange = dateRangeAsOf(getDateRangeFromPreset(datePreset), asOf);
    const fibCfg: Partial<FibConfig> = {
      lookbackBars,
      tolerancePct: tolPct / 100,
      bounceThresholdPct: bounceThreshPct / 100,
      bounceLookahead,
      holdBars,
      recentBounceBars,
      // Strength-score recency counts back from As of (empty = today).
      ...(asOf ? { asOfDate: asOf } : {}),
    };
    let globalDates: string[] = [];
    if (mode === "pairs") {
      try { globalDates = await fetchGlobalDates(); } catch {}
    }
    const token = ++runTokenRef.current;
    // A metric run over many names batch-loads the metric once (P12).
    if (metricSel && targetCount > 1) await primeSignalMetric([...iterTargets()].map((it) => it.ticker).filter((t) => !t.toUpperCase().startsWith("BASKET:")), metricSel);

    // Slots keep input order, so the result doesn't depend on which load finishes first.
    const slots: Array<{ row: FibRow } | { skip: SkippedEntry }> = new Array(targetCount);
    let done = 0;
    await forEachBounded(iterTargets(), async (item, i) => {
      try {
        const r = await fibScanItem(item, { dateRange, freq, fibCfg, metric: metricSel }, { globalDates });
        slots[i] = "skip" in r ? { skip: { ticker: item.key, reason: r.skip } } : { row: r.row };
      } catch (err: any) {
        slots[i] = { skip: { ticker: item.key, reason: err?.message || "error" } };
      }
      setProgress({ current: ++done, total: targetCount });
      if (item.pairA || done % 5 === 0) await new Promise((r) => setTimeout(r, 0));
    }, { isCancelled: () => cancelRef.current });
    if (token !== runTokenRef.current) { setRunning(false); return; } // metric switched mid-run
    const rows: FibRow[] = [];
    const resultSkipped: SkippedEntry[] = [];
    for (const s of slots) {
      if (!s) continue;
      if ("skip" in s) resultSkipped.push(s.skip);
      else rows.push(s.row);
    }

    setResults(rows);
    setSkipped(resultSkipped);
    setRanMetric(metricSel);
    setRunning(false);
  }, [iterTargets, targetCount, mode, freq, datePreset, asOf, lookbackBars, tolPct, bounceThreshPct, bounceLookahead, holdBars, recentBounceBars, metricSel]);
  const onFibMetric = useCallback((next: string) => {
    const m = normalizeMetricParam(next);
    if (m === fibMetric) return;
    runTokenRef.current++;
    cancelRef.current = true;
    setFibMetric(m);
    setResults([]); setSkipped([]); setRanMetric(null);
  }, [fibMetric]);

  // ── Display rows: nearest level per kind filter, then row filters
  const displayRows = useMemo<FibDisplayRow[]>(() => {
    const out: FibDisplayRow[] = [];
    for (const row of results) {
      const d = fibDisplayRow(row, { levelKind, maxAbsDistPct, minTouchesFilter, onlyRecentBounces });
      if (d) out.push(d);
    }
    return out;
  }, [results, levelKind, maxAbsDistPct, minTouchesFilter, onlyRecentBounces]);

  const sort = useTableSort<FibDisplayRow>("absDist", "asc", "asc", "fib");
  const fibCtx: FibCtx = { tolPct, bouncePct: bounceThreshPct, lookahead: bounceLookahead, holdBars, recentBars: recentBounceBars };

  // ── Saved workspace: settings only (scan rows/skipped are run results)
  const serializeWorkspace = useCallback(() => {
    const { rows: _r, skipped: _s, ...settings } = serializeState() as any;
    return {
      ...settings,
      basketId: basketScope.basketId,
      sortKey: sort.sortKey,
      sortDir: sort.sortDir,
    };
  }, [serializeState, basketScope.basketId, sort.sortKey, sort.sortDir]);
  const restoreWorkspace = useCallback((state: any) => {
    if (!state || typeof state !== "object") return;
    const { rows: _r, skipped: _s, ...settings } = state;
    hydrateState(settings);
    // Workspaces saved before the group scope kept geography here.
    if (!state.groupScope) group.hydrate({ nations: Array.isArray(state.geoNations) ? state.geoNations : undefined, exchanges: Array.isArray(state.geoExchanges) ? state.geoExchanges : undefined });
    if (typeof state.basketId === "string") basketScope.setBasketId(state.basketId);
    if (typeof state.sortKey === "string") sort.setSort(state.sortKey, state.sortDir === "desc" ? "desc" : "asc");
  }, [hydrateState, group.hydrate, basketScope.setBasketId, sort.setSort]);
  useWorkspaceTab("fib-screener", serializeWorkspace, restoreWorkspace);
  const cfRows = useMemo(() => cf.apply(displayRows), [cf.apply, displayRows]);
  const sortedRows = sort.apply(cfRows, (row, key) => {
    switch (key) {
      case "ticker": return row.key;
      case "swingHighDate": return row.swingDirection === "up" ? row.swingHighDate : row.swingLowDate;
      case "nearestRatio": return row.nearest.ratio;
      case "distancePct": return row.nearest.distancePct;
      case "absDist": return row.absDist;
      case "touchCount": return row.nearest.touchCount;
      case "bounceReverseRate": return row.nearest.bounceReverseRate;
      case "avgBounce": return row.nearest.avgBounceMagnitudePct;
      case "holdRate": return row.nearest.holdRate;
      case "lastTouchDate": return row.nearest.lastTouchDate;
      case "recentBounce": return row.nearest.recentBounce ? (row.nearest.recentBounceDate ?? "1") : null;
      case "compositeScore": return row.nearest.compositeScore;
      default: return null;
    }
  });

  // ── Row expand (all-levels mini table)
  const [expanded, setExpanded] = usePersistedExpanded<Set<string>>("fib-screener", new Set<string>());
  const toggleExpanded = useCallback((key: string) => {
    setExpanded((prev) => {
      const next = new Set(prev);
      next.has(key) ? next.delete(key) : next.add(key);
      return next;
    });
  }, []);

  // ── Multi-select
  const [selectedKeys, setSelectedKeys] = useState<Set<string>>(new Set());
  const toggleSelected = useCallback((key: string) => {
    setSelectedKeys((prev) => {
      const next = new Set(prev);
      next.has(key) ? next.delete(key) : next.add(key);
      return next;
    });
  }, []);

  // ── Send fib levels to Charts as seeded overlays (same store Levels & Trendlines uses).
  const seedRows = useCallback((rowsToSend: Array<{ row: FibRow; levels: FibRowLevel[] }>) => {
    for (const key of ["reit-viz-srlevel-seeds-v1", "reit-viz-srlevel-persistent-v1"]) {
      const raw = localStorage.getItem(key);
      let store: Record<string, any[]> = {};
      try { store = raw ? JSON.parse(raw) : {}; } catch { store = {}; }
      for (const { row, levels } of rowsToSend) {
        const anchor = (row.pairA ?? row.ticker).toUpperCase();
        const existing = Array.isArray(store[anchor]) ? store[anchor] : [];
        existing.push(...levels.map((l) => ({
          type: "fib", price: l.price,
          maType: null, maPeriod: null, fibLevel: l.ratio,
          touchCount: l.touchCount, bounceReverseRate: l.bounceReverseRate,
          holdRate: l.holdRate, compositeScore: l.compositeScore,
          futureBars: 60, createdAt: Date.now(),
          metric: (row as any).pairB ? "ratio" : row.metric ?? "close", pair: pairKeyOf((row as any).pairA, (row as any).pairB),
        })));
        store[anchor] = existing;
      }
      localStorage.setItem(key, JSON.stringify(store));
    }
  }, []);
  const sendToCharts = useCallback((rowsToSend: Array<{ row: FibRow; levels: FibRowLevel[] }>) => {
    if (rowsToSend.length === 0) return;
    try {
      seedRows(rowsToSend);
      const first = rowsToSend[0].row;
      const total = rowsToSend.reduce((s, r) => s + r.levels.length, 0);
      const toast = document.createElement("div");
      toast.textContent = `Sent ${total} fib level${total === 1 ? "" : "s"} (${rowsToSend.length} row${rowsToSend.length === 1 ? "" : "s"}) → Charts`;
      toast.className = "fixed top-4 right-4 z-50 px-3 py-2 rounded bg-amber-500/20 text-amber-300 text-xs font-mono border border-amber-500/40 shadow-lg";
      document.body.appendChild(toast);
      setTimeout(() => toast.remove(), 2500);
      // Research view: the ticker's price, or the pair's A/B ratio (ChartPane
      // applies the seeds keyed to the pane anchor = leg A of the ratio pane).
      sendConfigToCharts({
        ticker: first.pairA && first.pairB ? `${first.pairA.toUpperCase()}/${first.pairB.toUpperCase()}` : first.ticker.toUpperCase(),
        // Levels found on a metric live on the metric, so Charts opens that series (P12).
        ...(!first.pairA && first.metric ? { series: { kind: "metric" as const, metric: first.metric } } : {}),
        label: `${total} fib level${total === 1 ? "" : "s"}`,
        source: "research:fib",
        indicators: [],
      });
    } catch (err) { console.error("[FibScreener] send failed", err); }
  }, [seedRows]);

  // ── Pair detail overlay
  const [detailRow, setDetailRow] = useState<FibDisplayRow | null>(null);
  const [detailSeries, setDetailSeries] = useState<{ time: string; value: number }[] | undefined>(undefined);
  useEffect(() => {
    if (!detailRow || !detailRow.pairA || !detailRow.pairB) { setDetailSeries(undefined); return; }
    let alive = true;
    setDetailSeries(undefined);
    (async () => {
      try {
        const globalDates = await fetchGlobalDates();
        const pairData = await getYahooPairsRatio(detailRow.pairA!, detailRow.pairB!, globalDates);
        if (!alive) return;
        if (!pairData) { setDetailSeries([]); return; }
        let dates = pairData.indices.map((idx: number) => globalDates[idx] || "");
        let closes = pairData.prices;
        if (detailRow.freq !== "daily") {
          const ds = weeklyDownsample({ dates, closes, adjCloses: closes, highs: closes, lows: closes }, detailRow.freq);
          dates = ds.dates; closes = ds.closes;
        }
        const series: { time: string; value: number }[] = [];
        for (let i = 0; i < dates.length; i++) {
          if (dates[i] && Number.isFinite(closes[i])) series.push({ time: dates[i], value: closes[i] });
        }
        setDetailSeries(series);
      } catch { if (alive) setDetailSeries([]); }
    })();
    return () => { alive = false; };
  }, [detailRow]);

  // ── CSV export
  const exportCsv = useCallback(() => {
    if (sortedRows.length === 0) return;
    const headers = ["symbol", "name", "freq", "swing_dir", "swing_high", "swing_high_date", "swing_low", "swing_low_date", "current", "nearest_ratio", "nearest_kind", "nearest_price", "dist_pct", "touches", "bounce_rate", "avg_bounce_pct", "hold_rate", "last_touch", "recent_bounce", "score"];
    const dataRows = sortedRows.map((r) => [
      r.key, `"${r.name.replace(/"/g, '""')}"`, r.freq, r.swingDirection,
      r.swingHigh.toFixed(4), r.swingHighDate, r.swingLow.toFixed(4), r.swingLowDate,
      r.currentPrice.toFixed(4), r.nearest.ratio, r.nearest.kind, r.nearest.price.toFixed(4),
      r.nearest.distancePct.toFixed(4), r.nearest.touchCount,
      (r.nearest.bounceReverseRate * 100).toFixed(1), r.nearest.avgBounceMagnitudePct.toFixed(2),
      (r.nearest.holdRate * 100).toFixed(1), r.nearest.lastTouchDate ?? "",
      r.nearest.recentBounce ? "1" : "0", r.nearest.compositeScore.toFixed(3),
    ]);
    const csv = [headers.join(","), ...dataRows.map((r) => r.join(","))].join("\n");
    const blob = new Blob([csv], { type: "text/csv" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `fib-analysis-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }, [sortedRows]);

  const inputCls = "text-[11px] font-mono bg-background border border-border rounded px-2 py-1 text-foreground";
  const lblCls = "text-[9px] uppercase text-muted-foreground tracking-wider";
  const runLabel = mode === "pairs"
    ? `Run · ${targetCount.toLocaleString()} pairs (${pairLegs.length} legs)`
    : `Run · ${targetCount} tickers`;

  if (detailRow && detailRow.pairA && detailRow.pairB) {
    return (
      <PairSeriesDetailOverlay
        onBack={() => setDetailRow(null)}
        heading={`${detailRow.pairA} / ${detailRow.pairB}`}
        subtitle={`Fib levels · ${detailRow.freq} · swing ${detailRow.swingDirection === "up" ? "↑" : "↓"} ${detailRow.swingLow.toFixed(3)} → ${detailRow.swingHigh.toFixed(3)}`}
        series={detailSeries}
        seriesTitle={`${detailRow.pairA} / ${detailRow.pairB} ratio (${detailRow.freq})`}
        refLines={detailRow.levels.map((l) => ({
          value: l.price,
          color: l.kind === "extension" ? "rgba(168,85,247,0.5)" : "rgba(245,158,11,0.5)",
          style: 2,
          label: `Fib ${fmtRatio(l.ratio)}`,
        }))}
        storageKey="reit-viz:fib:pair-detail-indicators"
        testid="fib-pair-detail"
        fmt={(v) => v.toFixed(4)}
      />
    );
  }

  return (
    <div className="h-full overflow-y-auto" data-testid="fib-page">
      <div className="p-3 text-xs font-mono space-y-3">
        {/* Title */}
        <div className="flex items-start justify-between gap-2">
          <div>
            <h1 className="text-base font-bold">Fibonacci Analysis</h1>
            <p className="text-[10px] text-muted-foreground">
              Finds each symbol's dominant swing over the lookback window, lays the full fib ladder over it
              (retracements 0–1 plus 1.272/1.618/2.618 extensions in the trend direction), and ranks by distance
              to the nearest level with that level's historical touch/bounce behavior. Pairs mode scans every
              A/B ratio of the tickers in scope.
            </p>
          </div>
          <PagePresets
            storageKey="reit-viz:fib:presets"
            capture={() => { const { rows, skipped: sk, ...cfg } = serializeState() as any; return cfg; }}
            apply={hydrateState}
            testIdPrefix="fib-presets"
            universe={() => scanPool.map((t) => t.ticker)}
            pin={universePin}
          />
        </div>

        {/* Source, classification, geography, typed names, basket */}
        <GroupScopeControl scope={group} pairs={mode === "pairs"} dailySessions={mode === "pairs" && freq === "daily"} />
        <div className="flex items-center gap-1.5 flex-wrap">
          <Hinted id="shared-clf-search"><input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search ticker or name" className={`${inputCls} w-44`} data-testid="fib-search" /></Hinted>
          <BasketScopeSelect scope={basketScope} />
          <BasketPriceOnlyNote scope={basketScope} count={basketExtras.length} />
          {(search || basketScope.basketId) && (<span className="text-[10px] text-muted-foreground" data-testid="fib-pool-count">{scanPool.length} of {group.members.length} after search and basket</span>)}
        </div>
        {universePin.state && (
          <UniversePinBanner pin={universePin} liveTickers={liveScanTickers} available={fullPoolTickers} testIdPrefix="fib-pin" />
        )}

        {/* Scan config */}
        <div className="flex flex-wrap items-end gap-3 border border-border rounded p-2 bg-card/40">
          <div className="flex flex-col">
            <label className={lblCls}>Mode</label>
            <div className="flex rounded border border-border overflow-hidden mt-0.5">
              {(["tickers", "pairs"] as const).map((m) => (
                <button key={m} onClick={() => setMode(m)}
                  className={`px-2.5 py-1 text-[11px] ${mode === m ? "bg-primary/20 text-foreground" : "text-muted-foreground hover:bg-muted/40"}`}
                  data-testid={`fib-mode-${m}`}>
                  {m === "tickers" ? "Tickers" : "Universe pairs"}
                </button>
              ))}
            </div>
          </div>
          <div className="flex flex-col">
            <label className={lblCls}>Frequency</label>
            <div className="flex rounded border border-border overflow-hidden mt-0.5">
              {FREQS.map((f) => (
                <button key={f.key} onClick={() => setFreq(f.key)}
                  className={`px-2.5 py-1 text-[11px] ${freq === f.key ? "bg-primary/20 text-foreground" : "text-muted-foreground hover:bg-muted/40"}`}
                  data-testid={`freq-${f.key}`}>
                  {f.label}
                </button>
              ))}
            </div>
          </div>
          <div className="flex flex-col" data-testid="fib-metric-wrap">
            <Hinted id="fib-metric" span hint={{ does: "What the swing and fib ladder are found on: price (default) or a workbook metric, e.g. fib retracements of P/FFO FY2's last big move.", read: "On a metric, the series is the metric carried onto price dates and read close-only (high = low = close), so touches, bounces and holds count closes only. Level, Distance and the swing are in the metric's own values.", note: "Pairs keep their ratio. Quarterly / monthly series and series that reach zero or below are skipped. Changing it clears the results." }}><label className={lblCls}>Fib on</label></Hinted>
            <div className="mt-0.5"><MetricChangeControl metric={fibMetric} onChange={(v) => onFibMetric(v.metric)} testIdPrefix="fib-metric" hideChange disabled={running || mode === "pairs"} /></div>
          </div>
          <div className="flex flex-col">
            <label className={lblCls}>Date range</label>
            <select value={datePreset} onChange={(e) => setDatePreset(e.target.value)} className={`${inputCls} mt-0.5`} data-testid="fib-date-preset">
              {DATE_PRESETS.map((p) => (<option key={p.key} value={p.key}>{p.label}</option>))}
            </select>
          </div>
          <div className="flex flex-col">
            <label className={lblCls} title="Screen as of this date: the preset's span ending there, so the ladder is what it was that day. Empty = today.">As of</label>
            <div className="flex items-center gap-1 mt-0.5">
              <DateInput className="h-7 text-[11px] px-1.5 w-28" value={asOf} onChange={(v) => setAsOf(v || "")} data-testid="fib-asof" />
              {asOf && (<button type="button" className="text-[10px] text-muted-foreground hover:text-foreground" onClick={() => setAsOf("")} title="Back to today" data-testid="fib-asof-clear">Latest</button>)}
            </div>
          </div>
          <div className="flex flex-col">
            <label className={lblCls} title="Swing search window, in bars of the selected frequency">Lookback bars</label>
            <input type="number" min={10} step={1} value={lookbackBars}
              onChange={(e) => { const v = parseInt(e.target.value, 10); if (Number.isFinite(v) && v >= 10) setLookbackBars(v); }}
              className={`${inputCls} mt-0.5 w-20`} data-testid="fib-lookback" />
          </div>
          <div className="flex flex-col">
            <label className={lblCls} title="How close price must come to a level to count as a touch">Touch tol %</label>
            <input type="number" min={0.05} step={0.05} value={tolPct}
              onChange={(e) => { const v = parseFloat(e.target.value); if (Number.isFinite(v) && v > 0) setTolPct(v); }}
              className={`${inputCls} mt-0.5 w-20`} data-testid="fib-tolerance" />
          </div>
          <details className="text-[10px]">
            <summary className="cursor-pointer text-muted-foreground pb-1">Advanced</summary>
            <div className="flex flex-wrap items-end gap-3 pt-1">
              <div className="flex flex-col">
                <label className={lblCls} title="Move away from the level (as % of it) that counts as a bounce">Bounce %</label>
                <input type="number" min={0.1} step={0.1} value={bounceThreshPct}
                  onChange={(e) => { const v = parseFloat(e.target.value); if (Number.isFinite(v) && v > 0) setBounceThreshPct(v); }}
                  className={`${inputCls} mt-0.5 w-16`} data-testid="fib-bounce-thresh" />
              </div>
              <div className="flex flex-col">
                <label className={lblCls} title="Bars after a touch scanned for the bounce">Lookahead</label>
                <input type="number" min={1} step={1} value={bounceLookahead}
                  onChange={(e) => { const v = parseInt(e.target.value, 10); if (Number.isFinite(v) && v >= 1) setBounceLookahead(v); }}
                  className={`${inputCls} mt-0.5 w-14`} data-testid="fib-lookahead" />
              </div>
              <div className="flex flex-col">
                <label className={lblCls} title="Bars a level must hold without a close through it">Hold bars</label>
                <input type="number" min={1} step={1} value={holdBars}
                  onChange={(e) => { const v = parseInt(e.target.value, 10); if (Number.isFinite(v) && v >= 1) setHoldBars(v); }}
                  className={`${inputCls} mt-0.5 w-14`} data-testid="fib-holdbars" />
              </div>
              <div className="flex flex-col">
                <label className={lblCls} title="A bounce counts as 'recent' if its touch happened within this many bars of the end">Recent bars</label>
                <input type="number" min={1} step={1} value={recentBounceBars}
                  onChange={(e) => { const v = parseInt(e.target.value, 10); if (Number.isFinite(v) && v >= 1) setRecentBounceBars(v); }}
                  className={`${inputCls} mt-0.5 w-14`} data-testid="fib-recent-bars" />
              </div>
            </div>
          </details>
          <div className="flex-1" />
          {running ? (
            <button onClick={handleStop} className="text-[11px] font-bold px-4 py-1 rounded bg-rose-500/20 text-rose-300 border border-rose-500/40" data-testid="fib-stop">Stop</button>
          ) : (
            <button onClick={handleRun} disabled={targetCount === 0}
              className="text-[11px] font-bold px-4 py-1 rounded bg-primary text-primary-foreground disabled:opacity-50"
              data-testid="fib-run">
              {runLabel}
            </button>
          )}
          <AlertMeButton
            screenId="fib-levels"
            route="/fib-analysis"
            presetKey="reit-viz:fib:presets"
            defaultName={`Fib · ${mode === "pairs" ? "pairs" : "names"} · ${freq} · within ${maxAbsDistPct}%`}
            getSpec={() => {
              if (targetCount === 0) return { error: "Nothing in scope to screen." };
              if (asOf) return { error: "Clear the as-of date first — a nightly alert runs on each night's data." };
              return {
                spec: {
                  targets: [...iterTargets()], datePreset, freq, ...(metricSel ? { metric: metricSel } : {}),
                  fibCfg: { lookbackBars, tolerancePct: tolPct / 100, bounceThresholdPct: bounceThreshPct / 100, bounceLookahead, holdBars, recentBounceBars },
                  filters: { levelKind, maxAbsDistPct, minTouchesFilter, onlyRecentBounces },
                },
                summary: `Every night: scan ${targetCount} ${mode === "pairs" ? "pairs" : "names"}${metricSel ? ` on ${metricSel}` : ""} and report each one that newly comes within ${maxAbsDistPct}% of a ${levelKind === "all" ? "fib" : levelKind} level${minTouchesFilter > 0 ? ` with ≥${minTouchesFilter} touches` : ""}${onlyRecentBounces ? " that just bounced" : ""}.`,
              };
            }}
            getConfig={() => { const { rows, skipped: sk, ...cfg } = serializeState() as any; return cfg; }}
            testIdPrefix="fib-alert"
          />
        </div>

        {/* Progress */}
        {running && (<div className="text-[10px] text-muted-foreground">Scanning {progress.current} / {progress.total}…</div>)}

        {/* Post-scan display filters */}
        <div className="flex flex-wrap items-end gap-3 border border-border rounded p-2 bg-card/40">
          <div className="flex flex-col">
            <label className={lblCls} title="Only show rows whose nearest level is within this % of price">Max |dist| %</label>
            <input type="number" min={0.1} step={0.5} value={maxAbsDistPct}
              onChange={(e) => { const v = parseFloat(e.target.value); if (Number.isFinite(v) && v > 0) setMaxAbsDistPct(v); }}
              className={`${inputCls} mt-0.5 w-20`} data-testid="fib-max-dist" />
          </div>
          <div className="flex flex-col">
            <label className={lblCls} title="Minimum historical touches on the nearest level">Min touches</label>
            <input type="number" min={0} step={1} value={minTouchesFilter}
              onChange={(e) => { const v = parseInt(e.target.value, 10); if (Number.isFinite(v) && v >= 0) setMinTouchesFilter(v); }}
              className={`${inputCls} mt-0.5 w-16`} data-testid="fib-min-touches" />
          </div>
          <div className="flex flex-col">
            <label className={lblCls}>Levels</label>
            <div className="flex rounded border border-border overflow-hidden mt-0.5">
              {(["all", "retracement", "extension"] as const).map((k) => (
                <button key={k} onClick={() => setLevelKind(k)}
                  className={`px-2 py-1 text-[11px] ${levelKind === k ? "bg-primary/20 text-foreground" : "text-muted-foreground hover:bg-muted/40"}`}
                  data-testid={`fib-kind-${k}`}>
                  {k === "all" ? "All" : k === "retracement" ? "Retr" : "Ext"}
                </button>
              ))}
            </div>
          </div>
          <label className="flex items-center gap-1.5 text-[11px] pb-1 cursor-pointer" title="Only rows whose nearest level had a confirmed reversing bounce within the recent-bars window">
            <input type="checkbox" checked={onlyRecentBounces} onChange={(e) => setOnlyRecentBounces(e.target.checked)} data-testid="fib-only-bounces" />
            Recent bounces only
          </label>
          <div className="flex-1" />
          <span className="text-[10px] text-muted-foreground pb-1">
            {cfRows.length} of {results.length} scanned rows shown
          </span>
        </div>

        {/* Results */}
        <div className="border border-border rounded">
          <div className="flex items-center bg-card/50 border-b border-border">
            <span className="flex-1 px-2 py-1 text-[11px] font-bold">
              {cfRows.length} symbol{cfRows.length === 1 ? "" : "s"} near a fib level
              {skipped.length > 0 && (<span className="ml-2 text-[10px] text-muted-foreground">({skipped.length} skipped)</span>)}
              {ranMetric && results.length + skipped.length > 0 && (
                <span className="ml-2 text-[10px] font-normal text-amber-300" data-testid="fib-metric-note">
                  Found on {ranMetric} (close-only): swing, Level and Distance are in its values.
                </span>
              )}
            </span>
            <button
              onClick={() => sendToCharts(sortedRows.filter((r) => selectedKeys.has(r.key)).map((row) => ({ row, levels: row.levels })))}
              disabled={selectedKeys.size === 0}
              className="px-2 py-0.5 rounded text-[10px] bg-amber-500/20 text-amber-300 border border-amber-500/40 hover:bg-amber-500/30 disabled:opacity-40 disabled:cursor-not-allowed"
              data-testid="fib-send-selected"
              title="Draw every checked row's full fib ladder on the Charts tab">
              → Charts ({selectedKeys.size})
            </button>
            <button onClick={exportCsv} disabled={sortedRows.length === 0}
              className="mx-2 px-2 py-0.5 rounded text-[10px] border border-border text-muted-foreground hover:text-foreground hover:bg-card/80 disabled:opacity-40 disabled:cursor-not-allowed"
              data-testid="fib-export-csv">
              CSV
            </button>
          </div>
          {results.length === 0 && !running ? (
            <div className="p-3 text-[11px] text-muted-foreground">No results yet. Set the scope and config above, then click Run.</div>
          ) : (
            <TableWindow count={sortedRows.length} testId="fib-table-window">{(w) => (<>
              <ColumnFilterBar cf={cf} shown={cfRows.length} total={displayRows.length} className="px-2 py-1 border-b border-border" />
              <table className="w-full text-[11px]">
                <thead className="sticky top-0 z-20 bg-card [&_th]:bg-card">
                  <tr>
                    <th className="px-2 py-1">
                      <input type="checkbox"
                        checked={sortedRows.length > 0 && sortedRows.every((r) => selectedKeys.has(r.key))}
                        onChange={(e) => setSelectedKeys(e.target.checked ? new Set(sortedRows.map((r) => r.key)) : new Set())}
                        title="Select all" data-testid="fib-select-all" />
                    </th>
                    <th className="px-2 py-1" />
                    {(["ticker", "swingHighDate", "nearestRatio", "distancePct", "absDist", "touchCount", "bounceReverseRate", "avgBounce", "holdRate", "lastTouchDate", "recentBounce", "compositeScore"] as const).map((k) => {
                      const right = !(k === "ticker" || k === "swingHighDate" || k === "nearestRatio" || k === "lastTouchDate" || k === "recentBounce");
                      return (
                        <th key={k} data-col={k} className={`${right ? "text-right" : "text-left"} px-2 py-1 font-mono align-bottom`}>
                          <SortHeader label={fibH(k)} columnKey={k} sort={sort} hint={helpOf(FIB_COL[k], fibCtx)} align={right ? "right" : "left"}
                            filter={<ColumnFilterButton cf={cf} columnKey={k} rows={displayRows} />} />
                        </th>
                      );
                    })}
                    <th className="px-2 py-1" />
                  </tr>
                </thead>
                <tbody>
                  {sortedRows.length === 0 && displayRows.length > 0 && (
                    <tr><td colSpan={15} className="px-2 py-2 text-muted-foreground" data-testid="fib-cf-empty">No rows match the column filters.</td></tr>
                  )}
                  <SpacerRow height={w.padTop} colSpan={15} />
                  {sortedRows.slice(w.start, w.end).map((row, k) => {
                    const idx = w.start + k;
                    const isPair = !!(row.pairA && row.pairB);
                    const isOpen = expanded.has(row.key);
                    return [
                      <tr key={`${row.key}-${idx}`} className="border-t border-border hover:bg-card/40" data-testid={`fib-row-${row.key}-${idx}`}>
                        <td className="px-2 py-1">
                          <input type="checkbox" checked={selectedKeys.has(row.key)} onChange={() => toggleSelected(row.key)} data-testid={`fib-check-${row.key}-${idx}`} />
                        </td>
                        <td className="px-1 py-1">
                          <button onClick={() => toggleExpanded(row.key)} className="text-muted-foreground hover:text-foreground" title="Show all levels" data-testid={`fib-expand-${row.key}-${idx}`}>
                            {isOpen ? "▾" : "▸"}
                          </button>
                        </td>
                        <td className="px-2 py-1 font-bold whitespace-nowrap">
                          {isPair ? (
                            <button className="hover:underline text-left" onClick={() => setDetailRow(row)} title="Open pair detail with fib reference lines" data-testid={`fib-pair-open-${row.key}-${idx}`}>
                              {row.key}
                            </button>
                          ) : row.key}
                          <OpenInChartsButton ticker={isPair ? `${row.pairA!.toUpperCase()}/${row.pairB!.toUpperCase()}` : row.ticker.toUpperCase()} source="Fibonacci Analysis" testId={`fib-open-charts-${row.key}`} className="ml-1.5" />
                        </td>
                        <td className="px-2 py-1 whitespace-nowrap" title={`High ${row.swingHigh.toFixed(2)} on ${row.swingHighDate} · Low ${row.swingLow.toFixed(2)} on ${row.swingLowDate}`}>
                          {row.swingDirection === "up"
                            ? <span><span className="text-emerald-400">↑</span> {shortDate(row.swingLowDate)} → {shortDate(row.swingHighDate)}</span>
                            : <span><span className="text-rose-400">↓</span> {shortDate(row.swingHighDate)} → {shortDate(row.swingLowDate)}</span>}
                        </td>
                        <td className="px-2 py-1 whitespace-nowrap">
                          <span className={`px-1 py-0.5 rounded text-[10px] font-bold ${row.nearest.kind === "extension" ? "bg-purple-500/20 text-purple-300" : "bg-amber-500/20 text-amber-300"}`}>
                            {fmtRatio(row.nearest.ratio)} {row.nearest.kind === "extension" ? "X" : "R"}
                          </span>
                          <span className="ml-1.5 text-muted-foreground">{row.nearest.price.toFixed(2)}</span>
                        </td>
                        <td className={`px-2 py-1 text-right font-bold ${row.nearest.distancePct >= 0 ? "text-emerald-400" : "text-rose-400"}`}>
                          {row.nearest.distancePct >= 0 ? "+" : ""}{row.nearest.distancePct.toFixed(2)}%
                        </td>
                        <td className="px-2 py-1 text-right">{row.absDist.toFixed(2)}%</td>
                        <td className="px-2 py-1 text-right">{row.nearest.touchCount}</td>
                        <td className="px-2 py-1 text-right">{(row.nearest.bounceReverseRate * 100).toFixed(0)}%</td>
                        <td className="px-2 py-1 text-right">{row.nearest.avgBounceMagnitudePct.toFixed(1)}%</td>
                        <td className="px-2 py-1 text-right">{(row.nearest.holdRate * 100).toFixed(0)}%</td>
                        <td className="px-2 py-1 whitespace-nowrap">{row.nearest.lastTouchDate ? shortDate(row.nearest.lastTouchDate) : "—"}</td>
                        <td className="px-2 py-1 whitespace-nowrap">
                          {row.nearest.recentBounce && (
                            <span className="px-1 py-0.5 rounded text-[9px] bg-emerald-500/20 text-emerald-300 border border-emerald-500/40" title={`Bounced ${row.nearest.recentBounceDate ?? ""}`}>
                              ⤾ bounce
                            </span>
                          )}
                        </td>
                        <td className="px-2 py-1 text-right">{row.nearest.compositeScore.toFixed(2)}</td>
                        <td className="px-2 py-1">
                          <button onClick={() => sendToCharts([{ row, levels: row.levels }])}
                            className="text-[10px] px-2 py-0.5 rounded bg-amber-500/20 text-amber-300 border border-amber-500/40 hover:bg-amber-500/30"
                            data-testid={`fib-send-${row.key}-${idx}`}
                            title="Draw this symbol's full fib ladder on the Charts tab">
                            → Charts
                          </button>
                        </td>
                      </tr>,
                      isOpen && (
                        <tr key={`${row.key}-${idx}-detail`} className="border-t border-border/50 bg-card/20">
                          <td colSpan={15} className="px-6 py-2">
                            <table className="text-[10px]">
                              <thead>
                                <tr className="text-muted-foreground">
                                  {(["ladder.level", "ladder.price", "distancePct", "touchCount", "bounceReverseRate", "holdRate", "lastTouchDate"] as const).map((k) => {
                                    const left = k === "ladder.level" || k === "lastTouchDate";
                                    return (
                                      <th key={k} className={`${left ? "text-left" : "text-right"} pr-4 font-normal align-bottom`}>
                                        <ColHead label={fibH(k)} col={k} hintId={`col-fib-ladder-${k}`} hint={helpOf(FIB_COL[k], fibCtx)} align={left ? "left" : "right"} wrap={false} />
                                      </th>
                                    );
                                  })}
                                  <th className="pr-4" />
                                </tr>
                              </thead>
                              <tbody>
                                {[...row.levels].sort((a, b) => b.price - a.price).map((l) => (
                                  <tr key={`${row.key}-${l.kind}-${l.ratio}`} className={Math.abs(l.distancePct) === row.absDist ? "font-bold" : ""}>
                                    <td className="pr-4">
                                      <span className={l.kind === "extension" ? "text-purple-300" : "text-amber-300"}>
                                        {fmtRatio(l.ratio)} {l.kind === "extension" ? "X" : "R"}
                                      </span>
                                      {l.recentBounce && <span className="ml-1 text-emerald-300" title={`Bounced ${l.recentBounceDate ?? ""}`}>⤾</span>}
                                    </td>
                                    <td className="text-right pr-4">{l.price.toFixed(2)}</td>
                                    <td className={`text-right pr-4 ${l.distancePct >= 0 ? "text-emerald-400" : "text-rose-400"}`}>{l.distancePct >= 0 ? "+" : ""}{l.distancePct.toFixed(2)}%</td>
                                    <td className="text-right pr-4">{l.touchCount}</td>
                                    <td className="text-right pr-4">{(l.bounceReverseRate * 100).toFixed(0)}%</td>
                                    <td className="text-right pr-4">{(l.holdRate * 100).toFixed(0)}%</td>
                                    <td className="pr-4">{l.lastTouchDate ? shortDate(l.lastTouchDate) : "—"}</td>
                                    <td className="pr-4">
                                      <button onClick={() => sendToCharts([{ row, levels: [l] }])}
                                        className="text-[9px] px-1.5 py-0.5 rounded bg-amber-500/10 text-amber-300 dark:text-amber-300/80 border border-amber-500/30 hover:bg-amber-500/25"
                                        title="Draw just this level on the Charts tab">
                                        → Charts
                                      </button>
                                    </td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </td>
                        </tr>
                      ),
                    ];
                  })}
                  <SpacerRow height={w.padBottom} colSpan={15} />
                </tbody>
              </table>
            </>)}</TableWindow>
          )}
        </div>

        {/* Skipped */}
        <SkippedNames skipped={skipped} label="Skipped" testId="fib-skipped" />
      </div>
    </div>
  );
}
