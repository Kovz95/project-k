// Valuation Workbench (docs/valuation-pairs-consolidation-plan.md X3): the former
// Attribution page as the shell — one subject (ticker, A/B pair or basket), lens
// tabs Attribution / Premium ÷ Discount / Compare / Side by Side / Basket / Universe
// Table, a shared valuation-context strip and a two-tab verdict-backtest modal.
// Charts + panels: components/valuation/AttributionLens.tsx; the Premium ÷ Discount
// lens hosts the former Premium / Discount page body (PremiumDiscountLens).
// Aliases: /attribution → Attribution lens, /premium-discount → P/D lens.
import { usePersistedSort } from "@/lib/useTableSort";
import { useBasisFamilies } from "@/lib/useBasisFamilies";
import { useState, useEffect, useRef, useMemo, useCallback } from "react";
import { useAppContext } from "@/lib/appContext";
import { Button } from "@/components/ui/button";
import { Download, RefreshCw, Megaphone, FlaskConical, Tag, EyeOff, Maximize2, Shrink, Gauge } from "lucide-react";
import type { ActiveIndicators } from "@/components/ChartPane";
import IndicatorsPanel, { cloneIndicators } from "@/components/IndicatorsPanel";
import { getInstances, setInstances } from "@/lib/indicatorInstances";
import { TrendingUp } from "lucide-react";
import AttributionBacktestModal from "@/components/AttributionBacktestModal";
import { reportedEarningsDates } from "@/lib/reportedEarnings";
import GridProminenceToggle from "@/components/GridProminenceToggle";
import { cycleLabelsMode, labelsModeLabel, labelsModeTitle, normalizeLabelsMode, type LabelsMode } from "@/lib/gridPref";
import ClassificationFilters, { emptyClassFilters, applyClassFilters, serializeClassFilters, deserializeClassFilters } from "@/components/ClassificationFilters";
import { PagePresets } from "@/components/PagePresets";
import { useUniversePin } from "@/lib/universePin";
import { UniversePinBanner } from "@/components/UniversePinBanner";
import { useWorkspaceTab } from "@/lib/workspaceContext";
import { useColumnFilters } from "@/lib/columnFilters";
import AttributionCompare from "@/components/AttributionCompare";
import { multipleContext, multipleName, ValuationStrip } from "@/components/AttributionValuation";
import { useGeoFilter } from "@/lib/useGeoFilter";
import { useBaskets } from "@/lib/useBaskets";
import { Select, SelectTrigger, SelectValue, SelectContent, SelectItem } from "@/components/ui/select";
import { WINDOW_OPTIONS, BASIS_FAMILIES, BASIS_PERIODS, getBasisDef, loadBasisAligned, loadBasisAlignedAny, parseAttributionPair, computeAttributionRow, type BasisMode, type BasisFamily, type BasisPeriod, type AlignedData, type AttributionRow } from "@/lib/attribution";
import { useRollAdjust, ROLL_ADJUST_HELP } from "@/lib/useRollAdjust";
import {
  SinglePanel, RunsPanel, TablePanel, deriveAttributionView, readChartHeights, isValidChartHeights,
  CHART_HEIGHTS_KEY, ATTR_HEIGHTS_CHANGED_EVENT, ATTR_HEIGHTS_APPLY_EVENT, ATTR_AUTOSIZE_EVENT, ROLLING_OPTIONS,
  ATTR_TABLE_COLUMNS, RUN_TABLE_COLUMNS, newRunId, sanitizeRuns, fmtPct, fmtShare, colorForValue, downloadCsv,
  type AttrRunConfig,
} from "@/components/valuation/AttributionLens";
import { PremiumDiscountLens, PdTrackRecordPanel, type PdTrackRecord } from "@/components/valuation/PremiumDiscountLens";
import { BullBearLens } from "@/components/valuation/BullBearLens";
import { BB_HANDOFF_KEY } from "@/components/valuation/BullBearScreenerTab";
import { readUiSettings, type BBUiSettings } from "@/components/valuation/bullBearControls";
import { ValuationAsOfChip } from "@/components/ValuationAsOf";
import { useDataRev } from "@/lib/dataRefresh";

/** P/D valuation metrics that match an Attribution basis (first available wins). */
const basisMultipleMetrics = (fam: string, period: string): string[] =>
  fam === "EPS" ? [`P/E ${period}`, `P/EPS ${period}`] : [`P/${fam} ${period}`];

const WORKBENCH_MODES = ["single", "pd", "bullbear", "compare", "runs", "basket", "table"] as const;
type WorkbenchMode = typeof WORKBENCH_MODES[number];
const MODE_LABELS: Record<WorkbenchMode, string> = {
  single: "Attribution", pd: "Premium ÷ Discount", bullbear: "Bull / Bear", compare: "Compare", runs: "Side by Side", basket: "Basket", table: "Universe Table",
};
/** Alias entrances: /attribution → the Attribution lens, /premium-discount → the P/D lens. */
export type WorkbenchLens = "attribution" | "pd";

export default function ValuationWorkbench({ initialLens }: { initialLens?: WorkbenchLens } = {}) {
  const { filteredTickersList } = useAppContext();
  const tickers = useMemo(() => filteredTickersList.map(t => t.ticker), [filteredTickersList]);

  const [mode, setModeRaw] = useState<WorkbenchMode>("single");
  const [rollAdj, setRollAdj] = useRollAdjust();
  // Side-by-Side columns (each its own symbol/basis/period/window/freq/rolling).
  const [runs, setRuns] = useState<AttrRunConfig[]>([]);
  const [basisMode, setBasisMode] = useState<BasisMode>("auto");
  const [basisPeriod, setBasisPeriod] = useState<BasisPeriod>("FY2");
  const [windowDays, setWindowDays] = useState(252);
  const [rollingDays, setRollingDays] = useState(21);
  // Chart/decomposition frequency: weekly/monthly sample one point per ISO
  // week / calendar month and make the Rolling number mean bars of that
  // frequency instead of trading days.
  const [attrFreq, setAttrFreq] = useState<"daily" | "weekly" | "monthly">("daily");
  const basisFamilies = useBasisFamilies();
  const [aligned, setAligned] = useState<AlignedData | null>(null);
  // Lens scope (classification + country/exchange): the run list on Table and
  // Compare, the ticker picker on Single and Side by Side.
  const [classFilters, setClassFilters] = useState(emptyClassFilters());
  const [clfSearch, setClfSearch] = useState("");
  const [manualTickers, setManualTickers] = useState<Set<string>>(new Set());
  const geo = useGeoFilter(filteredTickersList, "attr-geo");
  // A template's exact saved run list (lib/universePin): the lens scope, or the basket on the Basket lens.
  const universePin = useUniversePin();
  // Basket mode
  const { baskets } = useBaskets();
  const [basketId, setBasketId] = useState("");
  const [resolvedBasis, setResolvedBasis] = useState<BasisFamily>("FFO");
  const [loadingSingle, setLoadingSingle] = useState(false);
  const [tableRows, setTableRows] = useState<AttributionRow[]>([]);
  const [loadingTable, setLoadingTable] = useState(false);
  const [tableProgress, setTableProgress] = useState<{ done: number; total: number } | null>(null);
  const [activeTicker, setActiveTicker] = useState("");
  const [sortKey, setSortKey] = usePersistedSort("valuation-workbench:key", "multipleShare");
  const [sortDir, setSortDir] = usePersistedSort<"asc" | "desc">("valuation-workbench:dir", "desc");
  // Per-column filters: universe/basket table + the Runs comparison table.
  const cf = useColumnFilters(ATTR_TABLE_COLUMNS, { persistKey: "attribution" });
  const cfRuns = useColumnFilters(RUN_TABLE_COLUMNS, { persistKey: "attribution-runs" });
  // Earnings-date vertical lines on the single-ticker charts (Charts-tab style)
  const [showEarnings, setShowEarnings] = useState(false);
  const [earningsDates, setEarningsDates] = useState<string[]>([]);
  const [showBacktest, setShowBacktest] = useState(false);
  // Premium ÷ Discount lens bridge: its verdict + walk-forward track record
  // (second tab of the backtest modal) and a one-shot "match basis" request
  // that sets its valuation metric from the Attribution basis.
  const [pdTrack, setPdTrack] = useState<PdTrackRecord | null>(null);
  const [valMetricRequest, setValMetricRequest] = useState<{ metrics: string[]; seq: number } | null>(null);
  const [backtestTab, setBacktestTab] = useState<"attribution" | "pd">("attribution");
  // One-shot: the lens applies the request in its (child) effect, then this
  // clears it so a later lens mount doesn't re-apply it over a hand-off / restore.
  useEffect(() => { if (valMetricRequest) setValMetricRequest(null); }, [valMetricRequest]);
  // Canonical indicators panel: per-chart configs for the three Single-mode
  // charts ("cum" | "roll" | "share"), rendered via the shared band renderer.
  const [indicatorsMap, setIndicatorsMap] = useState<Record<string, ActiveIndicators>>({});
  const [showIndicators, setShowIndicators] = useState(false);
  const [indicatorPaneId, setIndicatorPaneId] = useState("cum");
  // Fit to screen (Single + Side by Side): charts share the visible height
  // instead of fixed heights that push the page into scrolling. Remembered.
  const [fitCharts, setFitCharts] = useState(() => {
    try { return localStorage.getItem("reit-viz:attr-fit") !== "0"; } catch { return true; }
  });
  const toggleFit = useCallback(() => {
    setFitCharts(v => { try { localStorage.setItem("reit-viz:attr-fit", v ? "0" : "1"); } catch {} return !v; });
  }, []);
  // Valuation chart (multiple level vs history) in Single mode. Remembered.
  const [showValuation, setShowValuation] = useState(() => {
    try { return localStorage.getItem("reit-viz:attr-valuation") !== "0"; } catch { return true; }
  });
  const toggleValuation = useCallback(() => {
    setShowValuation(v => { try { localStorage.setItem("reit-viz:attr-valuation", v ? "0" : "1"); } catch {} return !v; });
  }, []);
  // Axis "Labels" toggle (same behavior as the Charts-tab toolbar button).
  // on → hover (labels only while the pointer is over a chart) → off → on
  const [showAxisLabels, setShowAxisLabels] = useState<LabelsMode>(() => {
    try { const v = localStorage.getItem("reit-viz:attr-axis-labels"); return v === "hover" ? "hover" : v !== "0"; } catch { return true; }
  });
  const toggleAxisLabels = useCallback(() => {
    setShowAxisLabels(v => {
      const next = cycleLabelsMode(v);
      try { localStorage.setItem("reit-viz:attr-axis-labels", next === "hover" ? "hover" : next ? "1" : "0"); } catch {}
      return next;
    });
  }, []);

  // A new Side-by-Side column starts from the Single Ticker settings.
  const newRunFromPage = useCallback((): AttrRunConfig => ({
    id: newRunId(), ticker: activeTicker, basisMode, basisPeriod, windowDays, rollingDays, freq: attrFreq,
  }), [activeTicker, basisMode, basisPeriod, windowDays, rollingDays, attrFreq]);
  const setMode = useCallback((m: WorkbenchMode) => {
    // First visit: A = the current settings, B = same name on the other
    // estimate year (the most common "run it again" question).
    if (m === "runs") setRuns(prev => {
      if (prev.length) return prev;
      const a = newRunFromPage();
      return [a, { ...a, id: newRunId(), basisPeriod: a.basisPeriod === "FY2" ? "FY1" : "FY2" }];
    });
    setModeRaw(m);
  }, [newRunFromPage]);
  const openRunInSingle = useCallback((c: AttrRunConfig) => {
    setActiveTicker(c.ticker); setBasisMode(c.basisMode); setBasisPeriod(c.basisPeriod);
    setWindowDays(c.windowDays); setRollingDays(c.rollingDays); setAttrFreq(c.freq);
    setModeRaw("single");
  }, []);

  // ── Workspace persistence (config only) — shared with the Templates button ──
  const captureState = useCallback(() => ({
    mode, basisMode, basisPeriod, windowDays, rollingDays, attrFreq,
    activeTicker, basketId, sortKey, sortDir, showEarnings, runs,
    classFilters: serializeClassFilters(classFilters),
    clfSearch,
    manualTickers: [...manualTickers],
    geo: { nations: [...geo.state.nations], exchanges: [...geo.state.exchanges] },
    indicatorsMap, showIndicators,
    colFilters: cf.filters, runsColFilters: cfRuns.filters,
  }), [mode, basisMode, basisPeriod, windowDays, rollingDays, attrFreq, activeTicker, basketId,
    sortKey, sortDir, showEarnings, runs, classFilters, clfSearch, manualTickers, geo.state, indicatorsMap, showIndicators,
    cf.filters, cfRuns.filters]);

  const applyState = useCallback((c: any) => {
    if (WORKBENCH_MODES.includes(c?.mode)) setModeRaw(c.mode);
    if (Array.isArray(c?.runs)) setRuns(sanitizeRuns(c.runs));
    if (typeof c?.basisMode === "string" && c.basisMode) setBasisMode(c.basisMode);
    if (BASIS_PERIODS.includes(c?.basisPeriod)) setBasisPeriod(c.basisPeriod);
    if (Number.isFinite(c?.windowDays)) setWindowDays(c.windowDays);
    if (Number.isFinite(c?.rollingDays)) setRollingDays(c.rollingDays);
    if (c?.attrFreq === "daily" || c?.attrFreq === "weekly" || c?.attrFreq === "monthly") setAttrFreq(c.attrFreq);
    if (typeof c?.activeTicker === "string" && c.activeTicker) setActiveTicker(c.activeTicker);
    if (typeof c?.basketId === "string") setBasketId(c.basketId);
    if (typeof c?.sortKey === "string" && c.sortKey) setSortKey(c.sortKey);
    if (c?.sortDir === "asc" || c?.sortDir === "desc") setSortDir(c.sortDir);
    if (typeof c?.showEarnings === "boolean") setShowEarnings(c.showEarnings);
    if (c?.classFilters) setClassFilters(deserializeClassFilters(c.classFilters));
    if (typeof c?.clfSearch === "string") setClfSearch(c.clfSearch);
    if (Array.isArray(c?.manualTickers)) setManualTickers(new Set(c.manualTickers.filter((t: any) => typeof t === "string")));
    if (c?.geo) {
      geo.setNations(new Set(Array.isArray(c.geo.nations) ? c.geo.nations : []));
      geo.setExchanges(new Set(Array.isArray(c.geo.exchanges) ? c.geo.exchanges : []));
    }
    if (c?.indicatorsMap && typeof c.indicatorsMap === "object") setIndicatorsMap(c.indicatorsMap);
    if (typeof c?.showIndicators === "boolean") setShowIndicators(c.showIndicators);
    if (c?.colFilters !== undefined) cf.setAll(c.colFilters);
    if (c?.runsColFilters !== undefined) cfRuns.setAll(c.runsColFilters);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [geo.setNations, geo.setExchanges, cf.setAll, cfRuns.setAll]);

  // Single-mode chart heights live in SinglePanel (+ localStorage); mirror them
  // here so the workspace snapshot carries them even while the panel is unmounted.
  const [chartHeights, setChartHeights] = useState<number[]>(readChartHeights);
  useEffect(() => {
    const onChanged = (e: Event) => {
      const h = (e as CustomEvent).detail;
      if (isValidChartHeights(h)) setChartHeights([...h]);
    };
    window.addEventListener(ATTR_HEIGHTS_CHANGED_EVENT, onChanged);
    return () => window.removeEventListener(ATTR_HEIGHTS_CHANGED_EVENT, onChanged);
  }, []);

  // Workspace snapshot = the Templates config + page layout prefs (kept out of
  // Templates so applying a template doesn't change layout).
  const serializeWorkspace = useCallback(() => ({
    ...captureState(),
    chartHeights, fitCharts, showValuation, showAxisLabels, indicatorPaneId,
    universePin: universePin.serialize(),
  }), [captureState, chartHeights, fitCharts, showValuation, showAxisLabels, indicatorPaneId, universePin.serialize]);
  const restoreWorkspace = useCallback((c: any) => {
    applyState(c);
    if (!c || typeof c !== "object") return;
    if ("universePin" in c) universePin.hydrate(c.universePin);
    if (isValidChartHeights(c.chartHeights)) {
      const h = [...c.chartHeights];
      setChartHeights(h);
      try { localStorage.setItem(CHART_HEIGHTS_KEY, JSON.stringify(h)); } catch {}
      window.dispatchEvent(new CustomEvent(ATTR_HEIGHTS_APPLY_EVENT, { detail: h }));
    }
    if (typeof c.fitCharts === "boolean") {
      setFitCharts(c.fitCharts);
      try { localStorage.setItem("reit-viz:attr-fit", c.fitCharts ? "1" : "0"); } catch {}
    }
    if (typeof c.showValuation === "boolean") {
      setShowValuation(c.showValuation);
      try { localStorage.setItem("reit-viz:attr-valuation", c.showValuation ? "1" : "0"); } catch {}
    }
    if (typeof c.showAxisLabels === "boolean" || c.showAxisLabels === "hover") {
      const m = normalizeLabelsMode(c.showAxisLabels);
      setShowAxisLabels(m);
      try { localStorage.setItem("reit-viz:attr-axis-labels", m === "hover" ? "hover" : m ? "1" : "0"); } catch {}
    }
    if (typeof c.indicatorPaneId === "string") setIndicatorPaneId(c.indicatorPaneId);
  }, [applyState, universePin.hydrate]);

  useWorkspaceTab("attribution", serializeWorkspace, restoreWorkspace);
  // Alias entrances (/attribution, /premium-discount): declared AFTER the
  // workspace restore so this effect runs last and the lens wins on that visit.
  // The Workbench instance survives hash navigation between its routes (same
  // component under wouter's Switch), so every entrance re-runs this and the
  // hand-off readers below; `pdEntrances` lets the P/D lens re-read its key.
  const [pdEntrances, setPdEntrances] = useState(0);
  useEffect(() => {
    if (initialLens === "pd") { setModeRaw("pd"); setPdEntrances((n) => n + 1); }
    else if (initialLens === "attribution") setModeRaw((m) => (m === "pd" ? "single" : m));
  }, [initialLens]);

  // Hand-off from the Attribution Screener ("Attr →"): open that name in Single
  // mode with the screener's basis and its window as the rolling span. Declared
  // after the workspace restore so its setters win the same batch; the ref
  // stops the default-ticker auto-select (same commit, stale "") overriding it.
  const handoffRef = useRef(false);
  useEffect(() => {
    let raw: string | null = null;
    try { raw = sessionStorage.getItem("reit-viz:attr-handoff"); sessionStorage.removeItem("reit-viz:attr-handoff"); } catch { /* blocked */ }
    if (!raw) return;
    try {
      const h = JSON.parse(raw);
      if (typeof h?.ticker !== "string" || !h.ticker) return;
      handoffRef.current = true;
      setActiveTicker(h.ticker);
      if (h.basisMode === "auto" || BASIS_FAMILIES.includes(h.basisMode)) setBasisMode(h.basisMode);
      if (BASIS_PERIODS.includes(h.basisPeriod)) setBasisPeriod(h.basisPeriod);
      if (Number.isFinite(h.rollingDays) && h.rollingDays >= 2) setRollingDays(h.rollingDays);
      if (Number.isFinite(h.windowDays) && h.windowDays >= 0) setWindowDays(h.windowDays);
      setAttrFreq("daily");
      setModeRaw("single");
    } catch { /* malformed */ }
  }, [initialLens]); // re-read on every alias entrance (no remount between the Workbench's routes)

  // Hand-off from the Valuation Screener's Bull / Bear tab ("lens ↗"): open that
  // name in the Bull / Bear lens with the screener's settings (one-shot request).
  const [bbRequest, setBbRequest] = useState<Partial<BBUiSettings> | null>(null);
  useEffect(() => { if (bbRequest) setBbRequest(null); }, [bbRequest]);
  useEffect(() => {
    let raw: string | null = null;
    try { raw = sessionStorage.getItem(BB_HANDOFF_KEY); sessionStorage.removeItem(BB_HANDOFF_KEY); } catch { /* blocked */ }
    if (!raw) return;
    try {
      const h = JSON.parse(raw);
      if (typeof h?.ticker !== "string" || !h.ticker) return;
      handoffRef.current = true;
      setActiveTicker(h.ticker);
      setModeRaw("bullbear");
      setBbRequest(readUiSettings(h));
    } catch { /* malformed */ }
  }, [initialLens]);

  useEffect(() => {
    if (!showEarnings || !activeTicker) {
      setEarningsDates([]);
      return;
    }
    let cancelled = false;
    const pair = parseAttributionPair(activeTicker);
    // Basket legs have no single earnings series — only plain-ticker legs mark.
    // Only days the company reported (lib/reportedEarnings), never the raw list.
    const legs = (pair ? [pair.a, pair.b] : [activeTicker]).filter(l => !l.startsWith("BASKET:"));
    Promise.all(legs.map(t => reportedEarningsDates(t).catch(() => [] as string[]))).then(results => {
      if (cancelled) return;
      const merged = new Set<string>();
      for (const dates of results) for (const d of dates) merged.add(d);
      setEarningsDates(Array.from(merged).sort());
    });
    return () => { cancelled = true; };
  }, [showEarnings, activeTicker]);

  // Auto-select first default ticker
  useEffect(() => {
    if (!activeTicker && tickers.length > 0 && !handoffRef.current) {
      const preferred = ["O", "SPG", "PLD", "AMT", "EQIX", "VICI", "WELL"].find(t => tickers.includes(t)) ?? tickers[0];
      setActiveTicker(preferred);
    }
  }, [tickers, activeTicker]);

  const dataRev = useDataRev(); // the nightly price update, under an open page
  // Load single ticker data
  const loadSingle = useCallback(async () => {
    if (!activeTicker) return;
    setLoadingSingle(true);
    try {
      const res = await loadBasisAlignedAny(
        activeTicker, basisMode, basisPeriod, undefined,
        (id) => { const b = baskets.find(x => x.id === id); return b ? { ...b } : undefined; },
      );
      setAligned(res?.aligned ?? null);
      if (res) setResolvedBasis(res.basis);
    } catch (err) {
      console.error("Attribution single loader failed", err);
      setAligned(null);
    } finally {
      setLoadingSingle(false);
    }
  }, [activeTicker, basisMode, basisPeriod, baskets, rollAdj, dataRev]);

  useEffect(() => { loadSingle(); }, [loadSingle]);

  // Universe list after classification + geo filters (drives the table mode).
  const liveUniverseTickers = useMemo(() => {
    let rows = applyClassFilters(filteredTickersList, classFilters, clfSearch, manualTickers);
    rows = geo.filterByGeo(rows);
    return rows.map((t: any) => t.ticker as string);
  }, [filteredTickersList, classFilters, clfSearch, manualTickers, geo.filterByGeo]);
  const poolTickers = useMemo(() => filteredTickersList.map((t: any) => t.ticker as string), [filteredTickersList]);
  const filteredUniverseTickers = useMemo(
    () => (universePin.exact ? universePin.pick(poolTickers, (t) => t) : liveUniverseTickers),
    [universePin.exact, universePin.pick, poolTickers, liveUniverseTickers],
  );

  const inLensScope = useMemo(() => new Set(filteredUniverseTickers), [filteredUniverseTickers]);

  const activeBasket = useMemo(() => baskets.find(b => b.id === basketId) ?? null, [baskets, basketId]);
  // Basket lens run list: the basket's members, or a template's exact saved list.
  const basketRunTickers = useMemo(
    () => (universePin.exact && universePin.tickers ? universePin.tickers : activeBasket?.tickers ?? null),
    [universePin.exact, universePin.tickers, activeBasket],
  );

  // Run attribution over an arbitrary ticker list (universe table or basket members).
  const cancelRef = useRef({ cancelled: false });
  const runTable = useCallback(async (list: string[]) => {
    cancelRef.current.cancelled = true;
    const token = { cancelled: false };
    cancelRef.current = token;
    setLoadingTable(true); setTableRows([]); setTableProgress({ done: 0, total: list.length });
    const results: AttributionRow[] = [];
    const CONCURRENCY = 8;
    let idx = 0, done = 0;
    async function worker() {
      for (;;) {
        if (token.cancelled) return;
        const i = idx++;
        if (i >= list.length) return;
        const ticker = list[i];
        try {
          const res = await loadBasisAligned(ticker, basisMode, basisPeriod);
          if (!res) { done++; setTableProgress({ done, total: list.length }); continue; }
          const row = computeAttributionRow(ticker, `${res.basis} ${basisPeriod}`, res.aligned, windowDays);
          if (row) results.push(row);
        } catch { /* skip */ }
        done++;
        if (!token.cancelled) setTableProgress({ done, total: list.length });
      }
    }
    await Promise.all(Array.from({ length: CONCURRENCY }, () => worker()));
    if (!token.cancelled) { setTableRows(results); setLoadingTable(false); setTableProgress(null); }
  }, [windowDays, basisMode, basisPeriod, rollAdj]);

  // Basket mode: recompute automatically whenever the basket or settings change.
  useEffect(() => {
    if (mode !== "basket") return;
    if (!basketRunTickers || basketRunTickers.length === 0) { setTableRows([]); return; }
    runTable(basketRunTickers);
  }, [mode, basketRunTickers, runTable, dataRev]);

  // Equal-weight aggregate across the computed rows (basket summary strip).
  // Column filters on top of the computed rows (tableRows = baseRows).
  const filteredTableRows = useMemo(() => cf.apply(tableRows), [cf.apply, tableRows]);
  const aggregate = useMemo(() => {
    if (!filteredTableRows.length) return null;
    const mean = (f: (r: AttributionRow) => number) => filteredTableRows.reduce((s, r) => s + f(r), 0) / filteredTableRows.length;
    const mult = mean(r => r.multiplePct), est = mean(r => r.estimatePct);
    const sumAbs = Math.abs(mult) + Math.abs(est);
    return {
      n: filteredTableRows.length,
      total: mean(r => r.totalPct),
      mult, est,
      multShare: sumAbs > 0 ? Math.abs(mult) / sumAbs : 0,
      estShare: sumAbs > 0 ? Math.abs(est) / sumAbs : 0,
    };
  }, [filteredTableRows]);

  // Derived paths. Weekly frequency: sample the aligned data to one point per
  // ISO week (identity survives pointwise) and convert the calendar window
  // from trading days to bars; the Rolling number then means BARS of the
  // chosen frequency (21 = 21 weeks on weekly).
  const { alignedView, cumPath, rollingPath, summary, start: viewStart, multPath } = useMemo(
    () => deriveAttributionView(aligned, attrFreq, windowDays, rollingDays),
    [aligned, attrFreq, windowDays, rollingDays],
  );
  const multCtx = useMemo(
    () => multipleContext(alignedView, viewStart, attrFreq, multipleName(getBasisDef(resolvedBasis, basisPeriod).label, basisPeriod)),
    [alignedView, viewStart, attrFreq, resolvedBasis, basisPeriod],
  );

  // Sort table rows
  const sortedRows = useMemo(() => {
    const arr = [...filteredTableRows];
    arr.sort((a, b) => {
      let va: number | string, vb: number | string;
      switch (sortKey) {
        case "ticker": va = a.ticker; vb = b.ticker; break;
        case "basis": va = a.basis; vb = b.basis; break;
        case "direction": va = a.sameDirection ? 1 : 0; vb = b.sameDirection ? 1 : 0; break;
        case "totalPct": va = a.totalPct; vb = b.totalPct; break;
        case "multiplePct": va = a.multiplePct; vb = b.multiplePct; break;
        case "estimatePct": va = a.estimatePct; vb = b.estimatePct; break;
        default: va = a.multipleShare; vb = b.multipleShare; break;
      }
      if (typeof va === "string" && typeof vb === "string") return sortDir === "asc" ? va.localeCompare(vb) : vb.localeCompare(va);
      return sortDir === "asc" ? (va as number) - (vb as number) : (vb as number) - (va as number);
    });
    return arr;
  }, [filteredTableRows, sortKey, sortDir]);

  function handleSort(k: string) {
    if (k === sortKey) setSortDir(d => d === "asc" ? "desc" : "asc");
    else { setSortKey(k); setSortDir(k === "ticker" ? "asc" : "desc"); }
  }

  // CSV export
  function handleExport() {
    if (mode === "single") {
      if (!cumPath.length) return;
      const header = "date,total_ln_pct,multiple_ln_pct,estimate_ln_pct";
      const rows = cumPath.map(p => `${p.date},${p.total.toFixed(4)},${p.mult.toFixed(4)},${p.est.toFixed(4)}`);
      const meta = `# ${activeTickerLabel} | basis=${resolvedBasis} ${basisPeriod} | window=${windowDays === 0 ? "YTD" : `${windowDays}d`} | bars=${attrFreq} | start=${summary?.startDate ?? ""} | end=${summary?.endDate ?? ""}`;
      const safeName = activeTickerLabel.replace(/[^A-Za-z0-9._\-]+/g, "-");
      downloadCsv([meta, header, ...rows].join("\n"), `attribution_${safeName}_${windowDays === 0 ? "ytd" : `${windowDays}d`}${attrFreq === "daily" ? "" : `_${attrFreq}`}.csv`);
    } else {
      if (!sortedRows.length) return;
      const header = "ticker,basis,total_pct,multiple_pct,estimate_pct,multiple_share,estimate_share,same_direction";
      const rows = sortedRows.map(r => [r.ticker, r.basis, r.totalPct.toFixed(4), r.multiplePct.toFixed(4), r.estimatePct.toFixed(4), r.multipleShare.toFixed(4), r.estimateShare.toFixed(4), r.sameDirection ? "1" : "0"].join(","));
      const meta = `# universe attribution | window=${windowDays === 0 ? "YTD" : `${windowDays}d`} | basis=${basisMode === "auto" ? "auto(FFO->EPS)" : basisMode} ${basisPeriod}`;
      downloadCsv([meta, header, ...rows].join("\n"), `attribution_universe_${windowDays === 0 ? "ytd" : `${windowDays}d`}.csv`);
    }
  }

  const tickerOptions = useMemo(
    () => [
      ...filteredTickersList
        .filter((t: any) => inLensScope.has(t.ticker))
        .map((t: any) => ({ ticker: t.ticker as string, name: t.name as string | undefined })),
      // Baskets are selectable directly or as pair legs ("WELL/healthcare").
      ...baskets.map(b => ({ ticker: `BASKET:${b.id}`, name: `${b.tickers.length} names · ${b.weighting || "equal"}`, label: b.name })),
    ],
    [filteredTickersList, inLensScope, baskets]
  );

  // Friendly display for pickers/headers: swap BASKET:<id> legs for names.
  const displaySymbol = useCallback((sym: string) => {
    const nameOf = (leg: string) => {
      if (!leg.startsWith("BASKET:")) return leg;
      const b = baskets.find(x => x.id === leg.slice("BASKET:".length));
      return b ? b.name : leg;
    };
    const pair = parseAttributionPair(sym);
    return pair ? `${nameOf(pair.a)}/${nameOf(pair.b)}` : nameOf(sym);
  }, [baskets]);
  const activeTickerLabel = useMemo(() => displaySymbol(activeTicker), [displaySymbol, activeTicker]);
  // Company name(s) for a symbol: a ticker's name, or both legs of a pair
  // ("Realty Income / NNN REIT"); baskets already display their own name.
  const nameByTicker = useMemo(() => new Map(filteredTickersList.map((t: any) => [String(t.ticker).toUpperCase(), t.name as string | undefined])), [filteredTickersList]);
  const nameOf = useCallback((sym: string): string | undefined => {
    if (!sym) return undefined;
    const one = (leg: string) => (leg.startsWith("BASKET:") ? undefined : nameByTicker.get(leg.toUpperCase()) || undefined);
    const pair = parseAttributionPair(sym);
    if (!pair) return one(sym);
    const a = one(pair.a), b = one(pair.b);
    return a || b ? `${a ?? displaySymbol(pair.a)} / ${b ?? displaySymbol(pair.b)}` : undefined;
  }, [nameByTicker, displaySymbol]);
  const resolveBasketFn = useCallback((id: string) => {
    const b = baskets.find(x => x.id === id);
    return b ? { ...b } : undefined;
  }, [baskets]);

  return (
    <div className="flex flex-col h-full bg-background text-foreground font-mono text-xs">
      {/* Header */}
      <div className="px-3 py-2 border-b border-border flex items-center justify-between flex-wrap gap-2">
        <div className="flex items-center gap-3">
          <h1 className="text-sm font-bold tracking-tight" data-testid="vwb-title">Valuation Workbench</h1>
          <span className="text-[10px] text-muted-foreground">{mode === "bullbear"
            ? "bear and bull P/FFO from four anchors — own history, peers, growth, rates — and the implied prices at today's consensus, for one name or all names in the scope"
            : mode === "pd"
            ? "growth-adjusted premium ÷ discount of the subject vs peers, a ticker, a group or a basket"
            : "Δln(P) = Δln(M) + Δln(E) — decompose returns into multiple expansion vs estimate revisions"}</span>
          {/* Templates per lens: the Attribution lenses share this store; the P/D lens keeps its own. */}
          {mode !== "pd" && mode !== "bullbear" && <PagePresets
            storageKey="reit-viz:attribution:presets"
            label="Templates"
            testIdPrefix="attr-presets"
            capture={captureState}
            apply={applyState}
            universe={() => (mode === "basket" ? basketRunTickers ?? [] : filteredUniverseTickers)}
            pin={universePin}
          />}
          {/* The P/D lens has its own chip, for its chosen metric. */}
          {mode !== "pd" && <ValuationAsOfChip testId="vwb-asof-chip" />}
          {/* One valuation-context block: the subject's multiple vs its trailing
              history, on every lens (Single shows the full strip in its own header). */}
          {mode === "pd" && multCtx && <ValuationStrip c={multCtx} compact testId="vwb-valuation-strip" />}
        </div>
        {/* Wraps (fit-to-window): at 1920 the Basis / Window / Freq / Rolling groups pushed the toggles off-screen. */}
        <div className="flex items-center gap-2 flex-wrap min-w-0">
          {/* Mode toggle */}
          <div className="flex items-center gap-0.5 border border-border rounded">
            {WORKBENCH_MODES.map(m => (
              <button key={m} onClick={() => setMode(m)} className={`px-2 py-1 text-[10px] whitespace-nowrap ${mode === m ? "bg-primary text-primary-foreground" : "hover:bg-muted"}`} data-testid={`attr-mode-${m}`} title={m === "bullbear" ? "Bull / Bear: a bear and a bull P/FFO from four anchors, the implied prices and R/R (upside ÷ downside), for one name or every name in the scope" : m === "runs" ? "2–3 independent runs next to each other — each with its own ticker, basis, period and window" : m === "pd" ? "Premium ÷ Discount: the subject's growth-adjusted premium vs a comparison (the former Premium / Discount page)" : m === "single" ? "Single-subject attribution: Δln(P) = Δln(M) + Δln(E)" : undefined}>
                {MODE_LABELS[m]}
              </button>
            ))}
          </div>
          {mode === "runs" && <span className="text-[10px] text-muted-foreground" data-testid="attr-runs-note">Each column has its own settings ↓</span>}
          {/* Basis */}
          {mode !== "runs" && mode !== "pd" && mode !== "bullbear" && <div className="flex items-center gap-1">
            <span className="text-[10px] text-muted-foreground">Basis:</span>
            <div className="flex items-center gap-0.5 border border-border rounded">
              {(["auto", ...basisFamilies] as BasisMode[]).map(b => (
                <button key={b} onClick={() => setBasisMode(b)} className={`px-1.5 py-0.5 text-[10px] ${basisMode === b ? "bg-primary text-primary-foreground" : "hover:bg-muted"}`}>
                  {b === "auto" ? "Auto" : b}
                </button>
              ))}
            </div>
          </div>}
          {/* Estimate period */}
          {mode !== "runs" && mode !== "pd" && mode !== "bullbear" && <div className="flex items-center gap-1">
            <span className="text-[10px] text-muted-foreground">Est:</span>
            <div className="flex items-center gap-0.5 border border-border rounded">
              {BASIS_PERIODS.map(p => (
                <button key={p} onClick={() => setBasisPeriod(p)} className={`px-1.5 py-0.5 text-[10px] ${basisPeriod === p ? "bg-primary text-primary-foreground" : "hover:bg-muted"}`}>
                  {p}
                </button>
              ))}
            </div>
            <button onClick={() => setRollAdj(!rollAdj)}
              className={`px-1.5 py-0.5 text-[10px] border rounded whitespace-nowrap ${rollAdj ? "border-primary/60 text-foreground bg-primary/15" : "border-border text-muted-foreground hover:bg-muted"}`}
              title={ROLL_ADJUST_HELP} data-testid="attr-roll-adjust">
              FY roll adj {rollAdj ? "on" : "off"}
            </button>
          </div>}
          {/* Window */}
          {mode !== "runs" && mode !== "pd" && mode !== "bullbear" && <div className="flex items-center gap-1">
            <span className="text-[10px] text-muted-foreground">Window:</span>
            <div className="flex items-center gap-0.5 border border-border rounded">
              {WINDOW_OPTIONS.map(o => (
                <button key={o.label} onClick={() => setWindowDays(o.days)} className={`px-1.5 py-0.5 text-[10px] ${windowDays === o.days ? "bg-primary text-primary-foreground" : "hover:bg-muted"}`}>{o.label}</button>
              ))}
            </div>
            <input
              type="number"
              min={2}
              max={5000}
              placeholder="custom d"
              defaultValue={WINDOW_OPTIONS.some(o => o.days === windowDays) ? "" : windowDays}
              className={`w-[76px] bg-transparent border rounded px-1 py-0.5 text-[10px] ${WINDOW_OPTIONS.some(o => o.days === windowDays) ? "border-border" : "border-primary text-primary"}`}
              title="Custom look-back window in trading days"
              onBlur={e => {
                const v = parseInt(e.target.value);
                if (!isNaN(v) && v >= 2 && v <= 5000) setWindowDays(v);
              }}
              onKeyDown={e => {
                if (e.key === "Enter") {
                  const v = parseInt((e.target as HTMLInputElement).value);
                  if (!isNaN(v) && v >= 2 && v <= 5000) setWindowDays(v);
                }
              }}
            />
          </div>}
          {/* Rolling (single mode only) */}
          {(mode === "single" || mode === "compare") && (
            <div className="flex items-center gap-1">
              <span className="text-[10px] text-muted-foreground">Freq:</span>
              <div className="flex items-center gap-0.5 border border-border rounded">
                {(["daily", "weekly", "monthly"] as const).map(f => (
                  <button
                    key={f}
                    onClick={() => setAttrFreq(f)}
                    className={`px-1.5 py-0.5 text-[10px] ${attrFreq === f ? "bg-primary text-primary-foreground" : "hover:bg-muted"}`}
                    title={f === "weekly" ? "One point per week — Rolling counts weeks" : f === "monthly" ? "One point per calendar month — Rolling counts months" : "Daily bars — Rolling counts trading days"}
                    data-testid={`attr-freq-${f}`}
                  >
                    {f === "daily" ? "D" : f === "weekly" ? "W" : "M"}
                  </button>
                ))}
              </div>
              <span className="text-[10px] text-muted-foreground ml-1">Rolling:</span>
              <div className="flex items-center gap-0.5 border border-border rounded">
                {ROLLING_OPTIONS.map(o => (
                  <button key={o.label} onClick={() => setRollingDays(o.days)} className={`px-1.5 py-0.5 text-[10px] ${rollingDays === o.days ? "bg-primary text-primary-foreground" : "hover:bg-muted"}`}>
                    {attrFreq === "weekly" ? `${o.days}w` : attrFreq === "monthly" ? `${o.days}mo` : o.label}
                  </button>
                ))}
              </div>
              <input
                type="number"
                min={2}
                max={1000}
                placeholder={attrFreq === "weekly" ? "custom w" : attrFreq === "monthly" ? "custom mo" : "custom d"}
                defaultValue={ROLLING_OPTIONS.some(o => o.days === rollingDays) ? "" : rollingDays}
                className={`w-[76px] bg-transparent border rounded px-1 py-0.5 text-[10px] ${ROLLING_OPTIONS.some(o => o.days === rollingDays) ? "border-border" : "border-primary text-primary"}`}
                title={`Custom rolling window in ${attrFreq === "weekly" ? "weeks" : attrFreq === "monthly" ? "months" : "trading days"}`}
                data-testid="attr-rolling-custom"
                onBlur={e => {
                  const v = parseInt(e.target.value);
                  if (!isNaN(v) && v >= 2 && v <= 1000) setRollingDays(v);
                }}
                onKeyDown={e => {
                  if (e.key === "Enter") {
                    const v = parseInt((e.target as HTMLInputElement).value);
                    if (!isNaN(v) && v >= 2 && v <= 1000) setRollingDays(v);
                  }
                }}
              />
            </div>
          )}
          {/* Earnings-date markers (single mode only) */}
          {mode === "single" && (
            <Button
              variant={showEarnings ? "default" : "outline"}
              size="sm"
              className="h-7 px-2 text-[10px]"
              onClick={() => setShowEarnings(v => !v)}
              data-testid="attr-toggle-earnings"
              title="Toggle earnings-date vertical lines on the charts"
            >
              <Megaphone className="w-3 h-3 mr-1" /> Earnings
            </Button>
          )}
          {mode === "single" && (
            <Button
              variant="outline"
              size="sm"
              className={`h-7 px-2 text-[10px] ${showAxisLabels === false ? "text-muted-foreground dark:text-muted-foreground/85" : showAxisLabels === "hover" ? "text-primary" : ""}`}
              onClick={toggleAxisLabels}
              data-testid="attr-toggle-labels"
              data-mode={showAxisLabels === false ? "off" : showAxisLabels === "hover" ? "hover" : "on"}
              title={labelsModeTitle(showAxisLabels)}
            >
              {showAxisLabels === false ? <EyeOff className="w-3 h-3 mr-1" /> : <Tag className="w-3 h-3 mr-1" />} {labelsModeLabel(showAxisLabels)}
            </Button>
          )}
          {mode === "single" && (
            <Button
              variant={showIndicators ? "default" : "outline"}
              size="sm"
              className="h-7 px-2 text-[10px]"
              onClick={() => setShowIndicators((v) => !v)}
              data-testid="attr-indicators-toggle"
              title="Indicators panel for the three attribution charts"
            >
              <TrendingUp className="w-3 h-3 mr-1" /> Indicators
            </Button>
          )}
          {mode === "single" && (
            <Button
              variant={showValuation ? "default" : "outline"}
              size="sm"
              className="h-7 px-2 text-[10px]"
              onClick={toggleValuation}
              data-testid="attr-toggle-valuation"
              title="Show the multiple's level against its trailing 5Y average and ±1σ/±2σ bands"
            >
              <Gauge className="w-3 h-3 mr-1" /> Valuation
            </Button>
          )}
          {(mode === "single" || mode === "runs") && (
            <Button
              variant={fitCharts ? "default" : "outline"}
              size="sm"
              className="h-7 px-2 text-[10px]"
              onClick={toggleFit}
              data-testid="attr-fit"
              title={fitCharts ? "Fit to screen is ON: charts share the visible height. Click for fixed heights (scroll)." : "Fit all charts to the screen (no scrolling)"}
            >
              <Shrink className="w-3 h-3 mr-1" /> Fit
            </Button>
          )}
          {mode === "single" && (
            <Button
              variant="ghost"
              size="sm"
              className="h-7 px-2 text-[10px]"
              onClick={() => window.dispatchEvent(new CustomEvent(ATTR_AUTOSIZE_EVENT))}
              data-testid="attr-autosize"
              title="Reset all chart sizes to defaults and refit their time scales"
            >
              <Maximize2 className="w-3 h-3 mr-1" /> Auto-size
            </Button>
          )}
          {mode === "pd" && (
            <Button
              variant="outline"
              size="sm"
              className="h-7 px-2 text-[10px]"
              onClick={() => setValMetricRequest({ metrics: basisMultipleMetrics(resolvedBasis, basisPeriod), seq: Date.now() })}
              data-testid="vwb-match-basis"
              title={`Set the Premium ÷ Discount valuation metric to the Attribution basis (${resolvedBasis} ${basisPeriod})`}
            >
              <Gauge className="w-3 h-3 mr-1" /> Match basis {resolvedBasis} {basisPeriod}
            </Button>
          )}
          {(mode === "single" || mode === "pd") && (
            <Button
              variant="default"
              size="sm"
              className="h-7 px-2 text-[10px]"
              onClick={() => { setBacktestTab(mode === "pd" ? "pd" : "attribution"); setShowBacktest(true); }}
              disabled={!alignedView && !pdTrack}
              data-testid="attr-backtest-open"
              title={mode === "pd" ? "Verdict backtests: the P/D verdict track record and the attribution-state forward returns" : "Historical forward returns conditioned on the current est-vs-multiple attribution state"}
            >
              <FlaskConical className="w-3 h-3 mr-1" /> Backtest
            </Button>
          )}
          {mode !== "runs" && mode !== "pd" && mode !== "bullbear" && (
            <Button variant="outline" size="sm" onClick={handleExport} className="h-7 px-2 text-[10px]" data-testid="attr-export">
              <Download className="w-3 h-3 mr-1" /> CSV
            </Button>
          )}
          {mode === "table" && (
            <Button variant="default" size="sm" onClick={() => runTable(filteredUniverseTickers)} disabled={loadingTable || filteredUniverseTickers.length === 0} className="h-7 px-2 text-[10px]" data-testid="attr-run-table">
              {loadingTable ? <RefreshCw className="w-3 h-3 mr-1 animate-spin" /> : <RefreshCw className="w-3 h-3 mr-1" />}
              Run on {filteredUniverseTickers.length}
            </Button>
          )}
          <GridProminenceToggle />
        </div>
      </div>

      {mode !== "pd" && mode !== "basket" && (
        <div className="px-3 py-1.5 border-b border-border bg-muted/10 flex-shrink-0" data-testid="attr-lens-scope">
          <ClassificationFilters
            filters={classFilters}
            onFiltersChange={setClassFilters}
            search={clfSearch}
            onSearchChange={setClfSearch}
            manualTickers={manualTickers}
            onManualTickersChange={setManualTickers}
            filteredCount={filteredUniverseTickers.length}
            totalCount={filteredTickersList.length}
            testIdPrefix="attr"
            extraFilters={geo.geoFilterUI}
          />
        </div>
      )}
      {mode !== "pd" && universePin.state && (
        <div className="px-3 py-1 border-b border-border flex-shrink-0">
          {mode === "basket"
            ? <UniversePinBanner pin={universePin} liveTickers={activeBasket?.tickers ?? []} testIdPrefix="attr-pin" />
            : <UniversePinBanner pin={universePin} liveTickers={liveUniverseTickers} available={poolTickers} testIdPrefix="attr-pin" />}
        </div>
      )}

      {/* Body — flex row so the indicators panel docks as a right sibling */}
      <div className="flex-1 flex min-h-0 overflow-hidden">
      <div className={mode === "pd" || mode === "bullbear" ? "flex-1 min-w-0 min-h-0 flex flex-col overflow-hidden" : "flex-1 min-w-0 overflow-auto"}>
        {mode === "single" ? (
          <SinglePanel
            indicatorsMap={indicatorsMap}
            tickerOptions={tickerOptions}
            activeTicker={activeTicker}
            activeTickerLabel={activeTickerLabel}
            setActiveTicker={setActiveTicker}
            aligned={alignedView}
            freqUnit={attrFreq === "weekly" ? "week" : attrFreq === "monthly" ? "month" : "day"}
            cumPath={cumPath}
            rollingPath={rollingPath}
            summary={summary}
            resolvedBasis={resolvedBasis}
            basisPeriod={basisPeriod}
            windowDays={windowDays}
            rollingDays={rollingDays}
            loadingSingle={loadingSingle}
            earningsDates={showEarnings ? earningsDates : []}
            showAxisLabels={showAxisLabels}
            fit={fitCharts}
            companyName={nameOf(activeTicker)}
            multCtx={multCtx}
            multPath={multPath}
            showValuation={showValuation}
          />
        ) : mode === "pd" ? (
          <PremiumDiscountLens
            subject={activeTicker}
            onSubjectChange={setActiveTicker}
            valMetricRequest={valMetricRequest}
            onTrackRecord={setPdTrack}
            handoffSeq={pdEntrances}
          />
        ) : mode === "bullbear" ? (
          <BullBearLens subject={activeTicker} onSubjectChange={setActiveTicker} tickerOptions={tickerOptions} settingsRequest={bbRequest} scopeTickers={filteredUniverseTickers} />
        ) : mode === "compare" ? (
          <AttributionCompare
            tickerOptions={tickerOptions}
            universeTickers={filteredUniverseTickers}
            basisMode={basisMode}
            period={basisPeriod}
            windowDays={windowDays}
            rollingDays={rollingDays}
            freq={attrFreq}
            displaySymbol={displaySymbol}
            resolveBasket={resolveBasketFn}
            onOpenSingle={(sym) => { setActiveTicker(sym); setMode("single"); }}
          />
        ) : mode === "runs" ? (
          <RunsPanel
            runs={runs}
            setRuns={setRuns}
            tickerOptions={tickerOptions}
            displaySymbol={displaySymbol}
            resolveBasket={resolveBasketFn}
            showAxisLabels={showAxisLabels}
            onOpenSingle={openRunInSingle}
            newRunFromPage={newRunFromPage}
            fit={fitCharts}
            nameOf={nameOf}
            cf={cfRuns}
          />
        ) : mode === "basket" ? (
          <div>
            <div className="px-3 py-2 border-b border-border bg-muted/20 flex items-center gap-4 flex-wrap">
              <Select value={basketId || undefined} onValueChange={setBasketId}>
                <SelectTrigger className="h-7 text-[11px] w-[240px]" data-testid="attr-basket-select">
                  <SelectValue placeholder="Pick a basket…" />
                </SelectTrigger>
                <SelectContent>
                  {baskets.map(b => (
                    <SelectItem key={b.id} value={b.id}>{b.name} ({b.tickers.length})</SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {baskets.length === 0 && <span className="text-[10px] text-muted-foreground">No baskets yet — create one on the Baskets tab.</span>}
              {aggregate && activeBasket && !loadingTable && (
                <div className="flex items-center gap-5 flex-wrap" data-testid="attr-basket-summary">
                  <div>
                    <div className="text-[9px] uppercase tracking-wide text-muted-foreground">Basket (equal-weight, n={aggregate.n})</div>
                    <div className="text-sm font-bold">{activeBasket.name}</div>
                  </div>
                  <div>
                    <div className="text-[9px] uppercase tracking-wide text-muted-foreground">Avg Total</div>
                    <div className={`text-sm font-bold ${colorForValue(aggregate.total)}`}>{fmtPct(aggregate.total)}</div>
                  </div>
                  <div>
                    <div className="text-[9px] uppercase tracking-wide text-muted-foreground">Avg Multiple</div>
                    <div className={`text-sm font-bold ${colorForValue(aggregate.mult)}`}>{fmtPct(aggregate.mult)}</div>
                    <div className="text-[9px] text-muted-foreground">share {fmtShare(aggregate.multShare)}</div>
                  </div>
                  <div>
                    <div className="text-[9px] uppercase tracking-wide text-muted-foreground">Avg Estimate</div>
                    <div className={`text-sm font-bold ${colorForValue(aggregate.est)}`}>{fmtPct(aggregate.est)}</div>
                    <div className="text-[9px] text-muted-foreground">share {fmtShare(aggregate.estShare)}</div>
                  </div>
                </div>
              )}
            </div>
            {activeBasket ? (
              <TablePanel
                rows={sortedRows}
                baseRows={tableRows}
                cf={cf}
                sortKey={sortKey}
                sortDir={sortDir}
                handleSort={handleSort}
                loadingTable={loadingTable}
                tableProgress={tableProgress}
                windowDays={windowDays}
              />
            ) : (
              <div className="p-4 text-[11px] text-muted-foreground">Pick a basket to decompose each member's return and see the equal-weight aggregate.</div>
            )}
          </div>
        ) : (
          <div>
            <TablePanel
              rows={sortedRows}
              baseRows={tableRows}
              cf={cf}
              sortKey={sortKey}
              sortDir={sortDir}
              handleSort={handleSort}
              loadingTable={loadingTable}
              tableProgress={tableProgress}
              windowDays={windowDays}
            />
          </div>
        )}
      </div>

      {/* Canonical indicators panel — Single mode's three charts. Real
          tickers thread through so Find-Best-MA / best-lag work; pair and
          basket symbols get no pane ticker (no single OHLC series). */}
      {showIndicators && mode === "single" && (() => {
        const plainTicker = activeTicker && !activeTicker.includes("/") && !activeTicker.startsWith("BASKET:") ? activeTicker : undefined;
        const panelPanes = [
          { id: "cum", label: "Cumulative price move (log %)", ticker: plainTicker },
          { id: "roll", label: "Rolling-window price move (log %)", ticker: plainTicker },
          { id: "share", label: "Multiple share of move %", ticker: plainTicker },
        ];
        const activeId = panelPanes.some((p) => p.id === indicatorPaneId) ? indicatorPaneId : "cum";
        return (
          <IndicatorsPanel
            panes={panelPanes}
            indicatorsMap={indicatorsMap}
            activePaneId={activeId}
            onSelectPane={setIndicatorPaneId}
            onChangeIndicators={(id, ind) => setIndicatorsMap((prev) => ({ ...prev, [id]: ind }))}
            onApplyToAllPanes={(ind) =>
              setIndicatorsMap((prev) => {
                const next = { ...prev };
                for (const p of panelPanes) next[p.id] = cloneIndicators(ind);
                return next;
              })
            }
            onCopyIndicatorToPane={(defId, srcId, target) =>
              setIndicatorsMap((prev) => {
                const src = getInstances(prev[srcId] || {}, defId);
                if (!src.length) return prev;
                const ids = target === "all" ? panelPanes.filter((p) => p.id !== srcId).map((p) => p.id) : [target];
                const next = { ...prev };
                for (const id of ids) next[id] = setInstances(next[id] || {}, defId, JSON.parse(JSON.stringify(src)));
                return next;
              })
            }
            onClose={() => setShowIndicators(false)}
            frequency={attrFreq}
            supportsPatterns={false}
          />
        );
      })()}
      </div>
      {showBacktest && (alignedView || pdTrack) && (
        <AttributionBacktestModal
          initialTab={backtestTab}
          extraTabs={[{
            id: "pd",
            label: "P/D verdict track record",
            content: <PdTrackRecordPanel track={pdTrack} onOpenLens={() => { setShowBacktest(false); setModeRaw("pd"); }} />,
          }]}
          aligned={alignedView}
          symbolLabel={activeTickerLabel}
          basisLabel={getBasisDef(resolvedBasis, basisPeriod).label}
          rollingDays={rollingDays}
          freqUnit={attrFreq === "weekly" ? "week" : attrFreq === "monthly" ? "month" : "day"}
          onClose={() => setShowBacktest(false)}
        />
      )}
    </div>
  );
}
