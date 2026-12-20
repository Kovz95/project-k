// Macro → Sensitivity: ranks every stock in scope by its sensitivity (β) to one
// macro factor — a FRED series from the macro catalog (10Y, 2s10s, real rates,
// breakevens, oil, CPI…) or any ticker — with an optional market control so the
// β is the factor's effect net of the equity market. Per-ticker regressions run
// in workers/macroSensitivity.worker.ts (kernel: lib/macroSensitivity.ts).

import { GlobalPickButton } from "@/components/GlobalTickerPicker";
import { useState, useEffect, useMemo, useRef, useCallback } from "react";
import { fetchWorkbookTickers, type TickerMeta } from "@/lib/fetchWorkbookTickers";
import { fetchTickerOHLCV } from "@/lib/fetchTickerOHLCV";
import { fetchMacroCatalog, fetchMacroSeries, type MacroSeriesMeta } from "@/lib/macroStatic";
import { sendConfigToCharts } from "@/lib/chartIndicatorHandoff";
import { useWorkspaceState } from "@/lib/workspaceState";
import { useWorkspaceTab } from "@/lib/workspaceContext";
import { useUniverse } from "@/lib/universeContext";
import { useGroupScope } from "@/lib/useGroupScope";
import { scopeLabel, type ScopeRow } from "@/lib/groupScope";
import { GroupScopeControl } from "@/components/GroupScopeControl";
import { SourceToggle } from "@/components/SourceToggle";
import { PagedRowsBar, usePagedRows } from "@/components/PagedRows";
import { useGeoFilter } from "@/lib/useGeoFilter";
import { useTableSort, SortHeader } from "@/lib/useTableSort";
import { Hinted } from "@/components/Hinted";
import type { Hint } from "@/lib/hints/types";
import { useBasketScope, BasketScopeSelect, BasketPriceOnlyNote } from "@/components/BasketScopeSelect";
import { useBasketOutsiders } from "@/lib/basketMembers";
import { PagePresets } from "@/components/PagePresets";
import { useUniversePin } from "@/lib/universePin";
import { UniversePinBanner } from "@/components/UniversePinBanner";
import { useColumnFilters, type FilterColumn } from "@/lib/columnFilters";
import { ColumnFilterBar, ColumnFilterButton } from "@/components/ColumnFilter";
import { createSweepPool } from "@/lib/sweepPool";
import { LOOKBACKS, loadMacroSensInputs, loadMacroSensY, betaUnitLabel, corrHandoffFor, type MacroSensRunMeta } from "@/lib/macroSensEngine";
import MetricChangeControl from "@/components/MetricChangeControl";
import { metricView } from "@/lib/metricView";
import { normalizeMetricParam, parseChangeParam, type ChangeMode } from "@shared/metricChange";
import "@/lib/hints/macroSensitivity"; // registers the msens-y-* hints
import { AlertMeButton } from "@/components/AlertMeButton";
import { OpenInChartsButton } from "@/components/OpenInChartsButton";
import {
  FREQ_ORDER,
  computeMacroSensitivity,
  samplePeriods,
  type FactorKind,
  type PeriodSeries,
  type SensConfig,
  type SensFreq,
  type SensRow,
} from "@/lib/macroSensitivity";
import { useClassTaxonomy, PEER_GROUP_KEYS, isPeerGroupKey, type PeerGroupKey } from "@/lib/classLevels";
import ClassificationFilters, {
  emptyClassFilters,
  applyClassFilters,
  serializeClassFilters,
  deserializeClassFilters,
  type ClassFilters,
} from "@/components/ClassificationFilters";

// ─── Types / constants ───────────────────────────────────────────────────────

type FactorSource = "macro" | "ticker";
type MarketCtrl = "none" | "SPY" | "VNQ" | "custom";
type GroupField = PeerGroupKey;

interface Row extends SensRow {
  name: string;
  group: string;
}


interface SkippedEntry { ticker: string; reason: string }

/** Correlation page pick-up key (read in Correlation.tsx). */
export const CORR_HANDOFF_KEY = "reit-viz:corr-handoff";
/** Row buttons that leave the page, while a run is going. */
const MID_RUN_TITLE = "Available when the run finishes: leaving this page mid-run loses the names still to come. Press Stop to open it now.";

const FREQS: Array<{ key: SensFreq; label: string; short: string }> = [
  { key: "daily", label: "Daily", short: "D" },
  { key: "weekly", label: "Weekly", short: "W" },
  { key: "monthly", label: "Monthly", short: "M" },
  { key: "quarterly", label: "Quarterly", short: "Q" },
];
const NATIVE_FREQ: Record<string, SensFreq> = { D: "daily", W: "weekly", M: "monthly", Q: "quarterly" };
const ROLL_DEFAULT: Record<SensFreq, number> = { daily: 252, weekly: 52, monthly: 36, quarterly: 12 };
const REGIME_DEFAULT: Record<SensFreq, number> = { daily: 126, weekly: 26, monthly: 6, quarterly: 2 };

const QUICK_FACTORS: Array<{ id: string; label: string }> = [
  { id: "DGS10", label: "10Y" },
  { id: "DGS2", label: "2Y" },
  { id: "SPREAD_10Y_2Y", label: "2s10s" },
  { id: "DFII10", label: "10Y real" },
  { id: "T10YIE", label: "10Y BE" },
  { id: "THREEFYTP10", label: "Term prem" },
  { id: "MORTGAGE30US", label: "Mortgage" },
  { id: "DCOILWTICO", label: "WTI" },
  { id: "VIXCLS", label: "VIX" },
];

const fmtB = (v: number | null | undefined, d = 2) =>
  v == null || !Number.isFinite(v) ? "—" : `${v >= 0 ? "+" : ""}${v.toFixed(d)}`;
const fmtN = (v: number | null | undefined, d = 2) => (v == null || !Number.isFinite(v) ? "—" : v.toFixed(d));
const betaCls = (v: number | null, t?: number | null) => {
  if (v == null || !Number.isFinite(v)) return "text-muted-foreground";
  const strong = t != null && Math.abs(t) >= 2;
  return `${v >= 0 ? "text-emerald-400" : "text-rose-400"}${strong ? " font-bold" : ""}`;
};



function Spark({ values, now }: { values: number[]; now: number | null }) {
  if (values.length < 2) return <span className="text-muted-foreground">—</span>;
  const W = 90, H = 20;
  const lo = Math.min(0, ...values), hi = Math.max(0, ...values);
  const span = hi - lo || 1;
  const y = (v: number) => H - 1 - ((v - lo) / span) * (H - 2);
  const pts = values.map((v, i) => `${((i / (values.length - 1)) * W).toFixed(1)},${y(v).toFixed(1)}`).join(" ");
  return (
    <svg width={W} height={H} className="inline-block align-middle">
      <line x1={0} x2={W} y1={y(0)} y2={y(0)} stroke="currentColor" strokeOpacity={0.25} strokeDasharray="2 2" />
      <polyline points={pts} fill="none" stroke={now != null && now < 0 ? "rgb(251,113,133)" : "rgb(52,211,153)"} strokeWidth={1.2} />
    </svg>
  );
}

// Column catalog (docs/plain-english-headers-plan.md §G6): header, filter label and hover
// definition per column. Keys are the persisted `macro-sens` sort/filter keys; the CSV
// keeps its machine headers. `unit` = "% per +100bp" (rate factors) or "% per +1%".
interface MsCtx { unit: string; market: string | null; roll: number | null; regime: number | null; /** Y metric of a metric run (absent = price). */ y?: string | null }
/** "Stock return" on price, "Change in <metric>" on a metric run. */
const yWhat = (c: MsCtx) => (c.y ? `Change in ${c.y}` : "Stock return");
const yOf = (c: MsCtx) => (c.y ? `the ${c.y} change` : "the stock's return");
interface MsCol { label: string; header?: (c: MsCtx) => string; hint?: (c: MsCtx) => Hint }
const withUnit = (label: string) => (c: MsCtx) => (c.unit ? `${label} (${c.unit})` : label);
const MS_COLS: Record<string, MsCol> = {
  ticker: { label: "Ticker", hint: () => ({ does: "Stock symbol; hover a cell for the name. An amber \"to <date>\" tag = price data ends early, so every value on the row is as of that date." }) },
  group: { label: "Group", hint: () => ({ does: "The name's classification group at the level picked in Group by." }) },
  beta: { label: "Beta to factor", header: withUnit("Beta to factor"), hint: (c) => ({ does: `${yWhat(c)} per factor move${c.unit ? ` (${c.unit})` : ""}, from a factor-only regression over the lookback.`, read: `Negative = ${c.y ? `${c.y} falls` : "the stock falls"} when the factor rises. Green = positive, red = negative; bold when |t| ≥ 2.` }) },
  t: { label: "t-stat", hint: () => ({ does: "OLS t-statistic of Beta to factor.", read: "|t| ≥ 2 is the usual bar for 'probably not luck'." }) },
  r2: { label: "R² factor only (%)", hint: (c) => ({ does: `Share of the variance of ${yOf(c)} the factor alone explains, in %.` }) },
  corr: { label: "Corr to factor", hint: (c) => ({ does: `Correlation of ${yOf(c)} with the factor's changes over the lookback.`, read: "−1 to +1; same sign as Beta to factor." }) },
  betaCtrl: { label: "Beta ex-market", header: withUnit("Beta ex-market"), hint: (c) => ({ does: `Factor beta with the ${c.market ?? "market"} return held constant (two-factor regression)${c.unit ? `, ${c.unit}` : ""}.`, read: "What the factor does to the stock beyond moving the whole market." }) },
  tCtrl: { label: "t-stat ex-market", hint: () => ({ does: "OLS t-statistic of Beta ex-market.", read: "|t| ≥ 2 ≈ probably not luck." }) },
  betaMkt: { label: "Market beta", hint: (c) => ({ does: `Beta to the ${c.market ?? "market"} return in the same two-factor regression (return per return).` }) },
  r2Ctrl: { label: "R² factor + market (%)", hint: (c) => ({ does: `Share of the variance of ${yOf(c)} explained by the factor and the market together, in %.` }) },
  rollNow: {
    label: "Beta now (rolling)",
    header: (c) => `Beta now (${c.roll ?? "rolling"}-period)${c.unit ? ` (${c.unit})` : ""}`,
    hint: (c) => ({ does: `Latest rolling beta over the last ${c.roll ?? "N"} periods${c.market ? `, ex-market (${c.market} held constant)` : " (factor only)"}.`, read: "Compare with the lookback beta to see whether the sensitivity has shifted lately." }),
  },
  rollPctile: { label: "Beta now %ile", hint: () => ({ does: "Where today's rolling beta sits in its own full history, 0–100.", read: "0 = the most negative it has been, 100 = the most positive." }) },
  spark: { label: "Rolling beta history", hint: () => ({ does: "The rolling beta over the full history (sparkline); hover a cell for its min / median / max." }) },
  betaRising: {
    label: "Beta when factor rising",
    hint: (c) => ({ does: `Beta over the periods when the factor had risen over the trailing ${c.regime ?? "N"} periods${c.market ? " (ex-market)" : ""}.`, read: "Hover a cell for how many periods it uses." }),
  },
  betaFalling: { label: "Beta when factor falling", hint: (c) => ({ does: `The same, over periods when the factor had fallen over the trailing ${c.regime ?? "N"} periods${c.market ? " (ex-market)" : ""}.` }) },
  n: { label: "Periods", hint: () => ({ does: "Observations (periods at the run frequency) in the lookback regression.", read: "Hover a cell for the date range." }) },
};

// Column filters — values in displayed units.
const COLUMNS: FilterColumn<Row>[] = [
  { key: "ticker", type: "text", label: MS_COLS.ticker.label, get: (r) => r.ticker },
  { key: "group", type: "cat", label: MS_COLS.group.label, get: (r) => r.group },
  { key: "beta", type: "num", label: MS_COLS.beta.label, get: (r) => r.beta },
  { key: "t", type: "num", label: MS_COLS.t.label, get: (r) => r.t },
  { key: "r2", type: "num", label: MS_COLS.r2.label, get: (r) => r.r2 * 100 },
  { key: "corr", type: "num", label: MS_COLS.corr.label, get: (r) => r.corr },
  { key: "betaCtrl", type: "num", label: MS_COLS.betaCtrl.label, get: (r) => r.betaCtrl },
  { key: "tCtrl", type: "num", label: MS_COLS.tCtrl.label, get: (r) => r.tCtrl },
  { key: "betaMkt", type: "num", label: MS_COLS.betaMkt.label, get: (r) => r.betaMkt },
  { key: "r2Ctrl", type: "num", label: MS_COLS.r2Ctrl.label, get: (r) => (r.r2Ctrl == null ? null : r.r2Ctrl * 100) },
  { key: "rollNow", type: "num", label: MS_COLS.rollNow.label, get: (r) => r.rollNow },
  { key: "rollPctile", type: "num", label: MS_COLS.rollPctile.label, get: (r) => r.rollPctile },
  { key: "betaRising", type: "num", label: MS_COLS.betaRising.label, get: (r) => r.betaRising },
  { key: "betaFalling", type: "num", label: MS_COLS.betaFalling.label, get: (r) => r.betaFalling },
  { key: "n", type: "num", label: MS_COLS.n.label, get: (r) => r.n },
];

// ─── Component ───────────────────────────────────────────────────────────────

export default function MacroSensitivity() {
  const { universeTickers } = useUniverse();
  const [allTickers, setAllTickers] = useState<TickerMeta[]>([]);
  useEffect(() => { fetchWorkbookTickers().then(setAllTickers).catch(() => {}); }, []);
  const [catalog, setCatalog] = useState<MacroSeriesMeta[]>([]);
  useEffect(() => { fetchMacroCatalog().then(setCatalog).catch(() => {}); }, []);

  // ── Scope
  const [classFilters, setClassFilters] = useState<ClassFilters>(emptyClassFilters);
  const [search, setSearch] = useState("");
  const [manualTickers, setManualTickers] = useState<Set<string>>(new Set());
  const [extraSymbols, setExtraSymbols] = useState("");
  const universeNarrowed = useMemo(
    () => (universeTickers ? allTickers.filter((t) => universeTickers.has(t.ticker)) : allTickers),
    [allTickers, universeTickers],
  );
  const geo = useGeoFilter(universeNarrowed, "msens-geo");
  const basketScope = useBasketScope("reit-viz:basket-scope:macro-sens");
  const universePin = useUniversePin();
  const filteredPool = useMemo(
    () => geo.filterByGeo(applyClassFilters(universeNarrowed as any[], classFilters, search, manualTickers))
      .filter((t: TickerMeta) => basketScope.inScope(t.ticker)),
    [universeNarrowed, classFilters, search, manualTickers, geo.filterByGeo, basketScope.members],
  );
  const extraList = useMemo(
    () => [...new Set(extraSymbols.split(/[\s,;]+/).map((s) => s.trim().toUpperCase()).filter(Boolean))],
    [extraSymbols],
  );
  // Global replaces the workbook filters with a group; names go by their listing.
  const group = useGroupScope(universeNarrowed as ScopeRow[], "msens-scope");
  const global = group.source === "global";
  const groupNames = useMemo(() => {
    if (!global) return [];
    const inBasket = (m: ScopeRow) => basketScope.inScope(m.ticker) || (!!m.fdsTicker && basketScope.inScope(m.fdsTicker));
    return group.rowsWithBasket(!!basketScope.members).filter(inBasket).map((m) => ({ label: m.inWorkbook ? m.ticker : scopeLabel(m), row: m }));
  }, [global, group.members, group.rowsWithBasket, basketScope.members, basketScope.inScope]);
  // Basket members outside the workbook run on price, like the typed extras.
  const basketOutside = useBasketOutsiders(basketScope.members, allTickers, group.pool);
  const basketExtras = useMemo(
    () => geo.filterByGeo(applyClassFilters(basketOutside as any[], classFilters, search, new Set())).map((r) => ({ label: scopeLabel(r), row: r })),
    [basketOutside, classFilters, search, geo.filterByGeo],
  );
  const metaByTicker = useMemo(() => {
    const m = new Map<string, any>(allTickers.map((t) => [t.ticker, t]));
    for (const n of groupNames) if (!m.has(n.label)) m.set(n.label, n.row);
    for (const n of basketExtras) if (!m.has(n.label)) m.set(n.label, n.row);
    return m;
  }, [allTickers, groupNames, basketExtras]);
  const liveTargets = useMemo(() => {
    const out: string[] = global ? groupNames.map((n) => n.label) : filteredPool.map((t: TickerMeta) => t.ticker);
    const have = new Set(out);
    for (const n of basketExtras) if (!have.has(n.label)) { out.push(n.label); have.add(n.label); }
    for (const s of extraList) if (!have.has(s)) { out.push(s); have.add(s); }
    return out;
  }, [filteredPool, extraList, global, groupNames, basketExtras]);
  // A template's exact saved list replaces the live definition (lib/universePin).
  // Targets are plain symbols run on price, so every saved name can run.
  const targets = useMemo(
    () => (universePin.exact && universePin.tickers ? universePin.tickers : liveTargets),
    [universePin.exact, universePin.tickers, liveTargets],
  );

  // ── Config
  const [factorSource, setFactorSource] = useState<FactorSource>("macro");
  const [macroId, setMacroId] = useState("DGS10");
  const [factorTicker, setFactorTicker] = useState("TLT");
  const [freq, setFreq] = useState<SensFreq>("weekly");
  const [lookback, setLookback] = useState("5y");
  const [marketCtrl, setMarketCtrl] = useState<MarketCtrl>("SPY");
  const [customMarket, setCustomMarket] = useState("RSP");
  const [lag, setLag] = useState(0);
  const [rollWindow, setRollWindow] = useState<number | null>(null);   // null = auto by freq
  const [regimeWindow, setRegimeWindow] = useState<number | null>(null);
  const classTax = useClassTaxonomy();
  const [groupField, setGroupField] = useState<GroupField>("subindustry");
  // Y on any metric (docs/metric-expansion-plan.md §3.7): "close" = the stock's price (default).
  const [yMetric, setYMetric] = useState("close");
  const [yChange, setYChange] = useState<ChangeMode | undefined>(undefined);
  const yMv = useMemo(() => metricView(yMetric, yChange), [yMetric, yChange]);
  /** Settings fields for the engine / alert: nothing on price (absent = price). */
  const ySettings = useMemo(() => (yMv.isPrice ? {} : { yMetric: yMv.metric, ...(yChange ? { yChange } : {}) }), [yMv, yChange]);

  const factorMeta = useMemo(() => catalog.find((c) => c.id === macroId), [catalog, macroId]);
  const nativeFreq: SensFreq = factorSource === "macro" ? (NATIVE_FREQ[factorMeta?.freq ?? "D"] ?? "daily") : "daily";
  const effFreq: SensFreq = FREQ_ORDER[Math.max(FREQ_ORDER.indexOf(freq), FREQ_ORDER.indexOf(nativeFreq))];
  const effRoll = rollWindow ?? ROLL_DEFAULT[effFreq];
  const effRegime = regimeWindow ?? REGIME_DEFAULT[effFreq];
  const marketSym = marketCtrl === "none" ? null : marketCtrl === "custom" ? customMarket.trim().toUpperCase() || null : marketCtrl;

  const catalogGroups = useMemo(() => {
    const m = new Map<string, MacroSeriesMeta[]>();
    for (const c of catalog) {
      const arr = m.get(c.category) ?? [];
      arr.push(c);
      m.set(c.category, arr);
    }
    return [...m.entries()];
  }, [catalog]);

  // ── Run state
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState({ current: 0, total: 0 });
  const [results, setResults] = useState<Row[]>([]);
  const [skipped, setSkipped] = useState<SkippedEntry[]>([]);
  const [runMeta, setRunMeta] = useState<MacroSensRunMeta | null>(null);
  const [runError, setRunError] = useState<string | null>(null);
  const cancelRef = useRef(false);

  const cf = useColumnFilters(COLUMNS, { persistKey: "macro-sens" });

  // ── Persistence
  const serializeState = useCallback(
    () => ({
      classFiltersSer: serializeClassFilters(classFilters),
      search,
      manualTickers: [...manualTickers],
      extraSymbols,
      factorSource, macroId, factorTicker, freq, lookback, marketCtrl, customMarket,
      lag, rollWindow, regimeWindow, groupField,
      ...(yMetric !== "close" ? { yMetric, ...(yChange ? { yChange } : {}) } : {}),
      colFilters: cf.filters,
      groupScope: group.serialize(),
      universePin: universePin.serialize(),
      // A global run can be thousands of rows, too many for session storage.
      rows: global ? [] : results,
      skipped,
      runMeta,
    }),
    [classFilters, search, manualTickers, extraSymbols, factorSource, macroId, factorTicker, freq, lookback,
     marketCtrl, customMarket, lag, rollWindow, regimeWindow, groupField, cf.filters, results, skipped, runMeta, group.serialize, global, universePin.serialize, yMetric, yChange],
  );
  const hydrateState = useCallback((state: any) => {
    if (!state || typeof state !== "object") return;
    if (state.classFiltersSer) setClassFilters(deserializeClassFilters(state.classFiltersSer));
    if (typeof state.search === "string") setSearch(state.search);
    if (Array.isArray(state.manualTickers)) setManualTickers(new Set(state.manualTickers.filter((t: any) => typeof t === "string")));
    if (typeof state.extraSymbols === "string") setExtraSymbols(state.extraSymbols);
    if (state.factorSource === "macro" || state.factorSource === "ticker") setFactorSource(state.factorSource);
    if (typeof state.macroId === "string" && state.macroId) setMacroId(state.macroId);
    if (typeof state.factorTicker === "string") setFactorTicker(state.factorTicker);
    if (FREQ_ORDER.includes(state.freq)) setFreq(state.freq);
    if (LOOKBACKS.some((l) => l.key === state.lookback)) setLookback(state.lookback);
    if (["none", "SPY", "VNQ", "custom"].includes(state.marketCtrl)) setMarketCtrl(state.marketCtrl);
    if (typeof state.customMarket === "string") setCustomMarket(state.customMarket);
    const num = (v: any) => typeof v === "number" && Number.isFinite(v);
    if (num(state.lag) && state.lag >= 0) setLag(state.lag);
    if (state.rollWindow === null || (num(state.rollWindow) && state.rollWindow >= 10)) setRollWindow(state.rollWindow);
    if (state.regimeWindow === null || (num(state.regimeWindow) && state.regimeWindow >= 1)) setRegimeWindow(state.regimeWindow);
    if (isPeerGroupKey(state.groupField)) setGroupField(state.groupField);
    // Absent = price (older states and presets).
    setYMetric(normalizeMetricParam(state.yMetric));
    setYChange(parseChangeParam(state.yChange));
    if (Array.isArray(state.rows)) setResults(state.rows);
    if (Array.isArray(state.skipped)) setSkipped(state.skipped);
    if (state.runMeta && typeof state.runMeta === "object") setRunMeta(state.runMeta);
    if (state.colFilters !== undefined) cf.setAll(state.colFilters);
    group.hydrate(state.groupScope);
    if ("universePin" in state) universePin.hydrate(state.universePin);
  }, [cf.setAll, group.hydrate, universePin.hydrate]);
  useWorkspaceState("macro-sensitivity", serializeState, hydrateState);

  // ── Saved-workspace snapshot (settings only — run results are too large and
  //    stay in the session-scoped useWorkspaceState above).
  const serializeWorkspace = useCallback(
    () => ({
      classFiltersSer: serializeClassFilters(classFilters),
      search,
      manualTickers: [...manualTickers],
      extraSymbols,
      factorSource, macroId, factorTicker, freq, lookback, marketCtrl, customMarket,
      lag, rollWindow, regimeWindow, groupField,
      ...(yMetric !== "close" ? { yMetric, ...(yChange ? { yChange } : {}) } : {}),
      colFilters: cf.filters,
      groupScope: group.serialize(),
      basketId: basketScope.basketId,
      universePin: universePin.serialize(),
      geoNations: [...geo.state.nations],
      geoExchanges: [...geo.state.exchanges],
    }),
    [classFilters, search, manualTickers, extraSymbols, factorSource, macroId, factorTicker, freq, lookback,
     marketCtrl, customMarket, lag, rollWindow, regimeWindow, groupField, cf.filters, basketScope.basketId, group.serialize,
     geo.state.nations, geo.state.exchanges, universePin.serialize, yMetric, yChange],
  );
  const restoreWorkspace = useCallback((state: any) => {
    if (!state || typeof state !== "object") return;
    // Settings share the session hydrate's validation; drop result fields so a
    // workspace load never clobbers the current run.
    const { rows: _r, skipped: _s, runMeta: _m, ...settings } = state;
    hydrateState(settings);
    if (typeof state.basketId === "string") basketScope.setBasketId(state.basketId);
    if (Array.isArray(state.geoNations)) geo.setNations(new Set(state.geoNations.filter((x: any) => typeof x === "string")));
    if (Array.isArray(state.geoExchanges)) geo.setExchanges(new Set(state.geoExchanges.filter((x: any) => typeof x === "string")));
  }, [hydrateState, basketScope.setBasketId, geo.setNations, geo.setExchanges]);
  useWorkspaceTab("macro-sensitivity", serializeWorkspace, restoreWorkspace);

  // ── Run
  const handleStop = useCallback(() => { cancelRef.current = true; }, []);
  const handleRun = useCallback(async () => {
    if (targets.length === 0) return;
    cancelRef.current = false;
    setRunError(null);
    setRunning(true);
    setResults([]);
    setSkipped([]);
    setProgress({ current: 0, total: targets.length });
    const inputs = await loadMacroSensInputs({ factorSource, macroId, factorTicker, factorMeta, effFreq, marketSym, lag, lookback, effRoll, effRegime, ...ySettings });
    if ("error" in inputs) {
      setRunError(inputs.error);
      setRunning(false);
      return;
    }
    const { factor, market, cfg, meta } = inputs;
    // Now, not at the end: the rows that stream in belong to this run, so the labels, the CSV
    // and "Corr →" must not describe the previous one.
    setRunMeta(meta);

    const rows: Row[] = [];
    const skip: SkippedEntry[] = [];
    let completed = 0;
    let lastFlush = 0;
    const pool = createSweepPool(() =>
      new Worker(new URL("../workers/macroSensitivity.worker.ts", import.meta.url), { type: "module" }));
    const queue = [...targets];
    const runItem = async (ticker: string) => {
      try {
        // Price, or the Y metric (refused when it updates too rarely for the sampling).
        const y = await loadMacroSensY(ticker, meta);
        if ("skip" in y) { skip.push({ ticker, reason: y.skip }); return; }
        const stock = y;
        const payload = { ticker, stock, factor, market, cfg };
        const res = await pool.run<any>({ type: "run", payload }, async () => computeMacroSensitivity(payload));
        if (!res) { skip.push({ ticker, reason: "no result" }); return; }
        if ("skip" in res) { skip.push({ ticker, reason: res.skip }); return; }
        const tm = metaByTicker.get(ticker);
        rows.push({ ...(res as SensRow), name: tm?.name ?? ticker, group: (tm?.[groupField] as string) || (tm ? "—" : "Off-universe") });
      } catch (e: any) {
        skip.push({ ticker, reason: e?.message ?? "error" });
      } finally {
        completed++;
        setProgress({ current: completed, total: targets.length });
        const now = performance.now();
        if (now - lastFlush > 400) { lastFlush = now; setResults([...rows]); }
      }
    };
    await Promise.all(
      Array.from({ length: Math.min(pool.size, queue.length) }, async () => {
        while (queue.length > 0 && !cancelRef.current) await runItem(queue.shift()!);
      }),
    );
    pool.terminate();
    setResults(rows);
    setSkipped(skip);
    setRunning(false);
  }, [targets, factorSource, macroId, factorTicker, factorMeta, effFreq, marketSym, lag, lookback, effRoll, effRegime, metaByTicker, groupField, ySettings]);

  // ── Table
  const sort = useTableSort<Row>(runMeta?.market ? "betaCtrl" : "beta", "asc", "desc", "macro-sens");
  const cfRows = useMemo(() => cf.apply(results), [cf.apply, results]);
  const sortedRows = sort.apply(cfRows, (row, key) => (row as any)[key] ?? null);
  const rowsPager = usePagedRows(sortedRows);

  // Group summary on the headline β (controlled when a market control was used).
  const headline = (r: Row) => (runMeta?.market ? r.betaCtrl : r.beta);
  const headlineT = (r: Row) => (runMeta?.market ? r.tCtrl : r.t);
  const groups = useMemo(() => {
    const m = new Map<string, Row[]>();
    for (const r of cfRows) {
      const arr = m.get(r.group) ?? [];
      arr.push(r);
      m.set(r.group, arr);
    }
    const out = [...m.entries()].map(([group, rs]) => {
      const bs = rs.map(headline).filter((v): v is number => v != null && Number.isFinite(v)).sort((a, b) => a - b);
      const mean = bs.length ? bs.reduce((s, v) => s + v, 0) / bs.length : null;
      const med = bs.length ? bs[Math.floor(bs.length / 2)] : null;
      const sig = rs.filter((r) => { const t = headlineT(r); return t != null && Math.abs(t) >= 2; }).length;
      return { group, n: rs.length, mean, med, sig };
    });
    out.sort((a, b) => (a.mean ?? 0) - (b.mean ?? 0));
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cfRows, runMeta]);
  const allMedian = useMemo(() => {
    const bs = cfRows.map(headline).filter((v): v is number => v != null && Number.isFinite(v)).sort((a, b) => a - b);
    return bs.length ? bs[Math.floor(bs.length / 2)] : null;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cfRows, runMeta]);

  // Rows whose data ends > 30 days before the freshest row are flagged: their
  // "now" values are as of that older date (stale workbook / delisted name).
  const staleCutoff = useMemo(() => {
    let max = "";
    for (const r of results) if (r.end > max) max = r.end;
    if (!max) return "";
    const d = new Date(`${max}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() - 30);
    return d.toISOString().slice(0, 10);
  }, [results]);

  const openCorrelation = useCallback((ticker: string) => {
    if (!runMeta) return;
    try {
      sessionStorage.setItem(CORR_HANDOFF_KEY, JSON.stringify(corrHandoffFor(ticker, runMeta)));
    } catch {}
    window.location.hash = "#/correlation";
  }, [runMeta]);

  const exportCsv = useCallback(() => {
    if (sortedRows.length === 0 || !runMeta) return;
    const headers = ["symbol", "name", "group", "n", "start", "end", "beta_raw", "t_raw", "r2_raw", "corr", "beta_ctrl", "t_ctrl", "beta_mkt", "r2_ctrl", "rolling_beta_now", "rolling_pctile", "rolling_min", "rolling_median", "rolling_max", "beta_rising", "n_rising", "beta_falling", "n_falling"];
    const v = (x: number | null) => (x == null || !Number.isFinite(x) ? "" : x.toFixed(4));
    const lines = sortedRows.map((r) => [
      r.ticker, `"${r.name.replace(/"/g, '""')}"`, `"${r.group.replace(/"/g, '""')}"`, r.n, r.start, r.end,
      v(r.beta), v(r.t), v(r.r2), v(r.corr), v(r.betaCtrl), v(r.tCtrl), v(r.betaMkt), v(r.r2Ctrl),
      v(r.rollNow), v(r.rollPctile), v(r.rollMin), v(r.rollMed), v(r.rollMax),
      v(r.betaRising), r.nRising, v(r.betaFalling), r.nFalling,
    ].join(","));
    const csv = [`# factor: ${runMeta.factorLabel}; freq: ${runMeta.freq}; beta unit: ${betaUnitLabel(runMeta)}; market control: ${runMeta.market ?? "none"}; lag: ${runMeta.lag}${runMeta.yMetric ? `; y: ${runMeta.yMetric} (${runMeta.yMode === "level" ? `level change, ${runMeta.yUnit || "units"}` : "% change"})` : ""}`, headers.join(","), ...lines].join("\n");
    const blob = new Blob([csv], { type: "text/csv" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `macro-sensitivity-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }, [sortedRows, runMeta]);

  const inputCls = "text-[11px] font-mono bg-background border border-border rounded px-2 py-1 text-foreground";
  const lblCls = "text-[9px] uppercase text-muted-foreground tracking-wider";
  const segBtn = (on: boolean) => `px-2.5 py-1 text-[11px] ${on ? "bg-primary/20 text-foreground" : "text-muted-foreground hover:bg-muted/40"}`;
  const unitLabel = runMeta ? betaUnitLabel(runMeta) : "";
  const hasCtrl = !!runMeta?.market;
  const msCtx: MsCtx = { unit: unitLabel, market: runMeta?.market ?? null, roll: runMeta?.rollWindow ?? null, regime: runMeta?.regimeWindow ?? null, y: runMeta?.yMetric ?? null };

  return (
    <div className="h-full overflow-y-auto" data-testid="macro-sens-page">
      <div className="p-3 text-xs font-mono space-y-3">
        {/* Title */}
        <div className="flex items-start justify-between gap-2">
          <div>
            <h1 className="text-base font-bold">Macro Sensitivity</h1>
            <p className="text-[10px] text-muted-foreground max-w-4xl">
              Regresses each stock's return on changes in one macro factor and ranks the scope by the slope (β).
              Rate-type factors (yields, spreads, unemployment) use the change in bp, and β is the % return per +100bp.
              Other factors (oil, VIX, CPI, any ticker) use the % change, and β is the % return per +1% factor move.
              With a market control, the controlled β (β ctrl) is the factor's effect with the market's move held constant.
            </p>
            {!yMv.isPrice && (
              <Hinted id="msens-y-summary" span><p className="text-[10px] text-amber-300 dark:text-amber-300/90 max-w-4xl" data-testid="msens-y-summary">
                Y = the change in {yMv.label}{yMv.mode === "level" ? ` — β is ${yMv.unit || "units"} of ${yMv.metric} per ${yMv.unit ? "bp" : "+100bp"} of a rate factor (per +1% of other factors)` : ` — β is the % change in ${yMv.metric} per +100bp (per +1% of other factors)`}.
                Series that update quarterly only run at Quarterly sampling, monthly ones at Monthly or Quarterly; names without {yMv.metric} are skipped.
              </p></Hinted>
            )}
          </div>
          <PagePresets
            storageKey="reit-viz:macro-sens:presets"
            capture={() => { const { rows, skipped: sk, runMeta: rm, ...c } = serializeState() as any; return c; }}
            apply={hydrateState}
            testIdPrefix="msens-presets"
            universe={() => targets}
            pin={universePin}
          />
        </div>

        {/* Scope */}
        {global && <GroupScopeControl scope={group} dailySessions={effFreq === "daily"} />}
        <div className="flex items-center gap-1.5 flex-wrap">
          {!global && <SourceToggle scope={group} />}
          {!global && <ClassificationFilters
            filters={classFilters}
            onFiltersChange={setClassFilters}
            search={search}
            onSearchChange={setSearch}
            manualTickers={manualTickers}
            onManualTickersChange={setManualTickers}
            filteredCount={filteredPool.length}
            totalCount={universeNarrowed.length}
            testIdPrefix="msens"
            extraFilters={geo.geoFilterUI}
          />}
          <BasketScopeSelect scope={basketScope} />
          <BasketPriceOnlyNote scope={basketScope} count={basketExtras.length} />
          <input value={extraSymbols} onChange={(e) => setExtraSymbols(e.target.value)}
            placeholder="+ any symbols (AAPL, XLU, …)"
            title="Extra symbols outside the workbook universe (prices from the alert price store), comma- or space-separated"
            className={`${inputCls} w-60 shrink-0`} data-testid="msens-extra-symbols" />
          <GlobalPickButton testId="msens-extra-symbols-global" onPick={(sym) => setExtraSymbols((prev) => (prev.trim() ? `${prev.trim().replace(/[,\s]+$/, "")}, ${sym}` : sym))} />
        </div>

        {/* Factor + model config */}
        <div className="flex flex-wrap items-end gap-3 border border-border rounded p-2 bg-card/40">
          <div className="flex flex-col" data-testid="msens-y-wrap">
            <Hinted id="msens-y-metric" span><label className={lblCls}>Y (what moves)</label></Hinted>
            <MetricChangeControl
              metric={yMetric}
              changeMode={yChange}
              onChange={(v) => { setYMetric(normalizeMetricParam(v.metric)); setYChange(v.changeMode); }}
              testIdPrefix="msens-y"
              className="mt-0.5"
            />
          </div>
          <div className="flex flex-col">
            <label className={lblCls}>Factor</label>
            <div className="flex items-center gap-1 mt-0.5">
              <div className="flex rounded border border-border overflow-hidden">
                <button onClick={() => setFactorSource("macro")} className={segBtn(factorSource === "macro")} data-testid="msens-src-macro">Macro</button>
                <button onClick={() => setFactorSource("ticker")} className={segBtn(factorSource === "ticker")} data-testid="msens-src-ticker">Ticker</button>
              </div>
              {factorSource === "macro" ? (
                <select value={macroId} onChange={(e) => setMacroId(e.target.value)} className={`${inputCls} max-w-[260px]`} data-testid="msens-factor">
                  {catalog.length === 0 && <option value={macroId}>{macroId}</option>}
                  {catalogGroups.map(([cat, items]) => (
                    <optgroup key={cat} label={cat}>
                      {items.map((c) => (<option key={c.id} value={c.id}>{c.label} ({c.id})</option>))}
                    </optgroup>
                  ))}
                </select>
              ) : (
                <span className="flex items-center gap-1">
                  <input value={factorTicker} onChange={(e) => setFactorTicker(e.target.value.toUpperCase())}
                    className={`${inputCls} w-24`} placeholder="TLT" data-testid="msens-factor-ticker" />
                  <GlobalPickButton testId="msens-factor-ticker-global" onPick={(sym) => setFactorTicker(sym)} />
                </span>
              )}
            </div>
          </div>
          <div className="flex flex-col">
            <label className={lblCls} title={nativeFreq !== "daily" ? `This factor is published ${nativeFreq}; finer frequencies run at ${nativeFreq}` : "Return frequency"}>
              Frequency{effFreq !== freq ? ` → ${effFreq}` : ""}
            </label>
            <div className="flex rounded border border-border overflow-hidden mt-0.5">
              {FREQS.map((f) => (
                <button key={f.key} onClick={() => setFreq(f.key)} className={segBtn(freq === f.key)}
                  disabled={FREQ_ORDER.indexOf(f.key) < FREQ_ORDER.indexOf(nativeFreq)}
                  title={FREQ_ORDER.indexOf(f.key) < FREQ_ORDER.indexOf(nativeFreq) ? `Factor is ${nativeFreq}` : f.label}
                  data-testid={`msens-freq-${f.key}`}>
                  {f.short}
                </button>
              ))}
            </div>
          </div>
          <div className="flex flex-col">
            <label className={lblCls}>Lookback</label>
            <div className="flex rounded border border-border overflow-hidden mt-0.5">
              {LOOKBACKS.map((l) => (
                <button key={l.key} onClick={() => setLookback(l.key)} className={segBtn(lookback === l.key)} data-testid={`msens-lookback-${l.key}`}>{l.label}</button>
              ))}
            </div>
          </div>
          <div className="flex flex-col">
            <label className={lblCls} title="Adds the market's return as a second regressor so β ctrl is net of equity-market moves">Market control</label>
            <div className="flex items-center gap-1 mt-0.5">
              <div className="flex rounded border border-border overflow-hidden">
                {(["none", "SPY", "VNQ", "custom"] as const).map((m) => (
                  <button key={m} onClick={() => setMarketCtrl(m)} className={segBtn(marketCtrl === m)} data-testid={`msens-mkt-${m}`}>
                    {m === "none" ? "None" : m === "custom" ? "Other" : m}
                  </button>
                ))}
              </div>
              {marketCtrl === "custom" && (
                <span className="flex items-center gap-1">
                  <input value={customMarket} onChange={(e) => setCustomMarket(e.target.value.toUpperCase())}
                    className={`${inputCls} w-20`} data-testid="msens-mkt-custom" />
                  <GlobalPickButton testId="msens-mkt-custom-global" onPick={(sym) => setCustomMarket(sym)} />
                </span>
              )}
            </div>
          </div>
          <div className="flex flex-col">
            <label className={lblCls} title="Factor change leads the stock return by N periods (e.g. 1 for monthly data released after month end)">Lag</label>
            <input type="number" min={0} max={24} step={1} value={lag}
              onChange={(e) => { const v = parseInt(e.target.value, 10); if (Number.isFinite(v) && v >= 0 && v <= 24) setLag(v); }}
              className={`${inputCls} mt-0.5 w-14`} data-testid="msens-lag" />
          </div>
          <details className="self-end">
            <summary className="text-[10px] text-muted-foreground cursor-pointer select-none pb-1">Advanced</summary>
            <div className="flex flex-wrap gap-3 mt-1">
              <div className="flex flex-col">
                <label className={lblCls} title="Periods per rolling-β window (blank = auto)">Rolling window</label>
                <input type="number" min={10} step={1} value={rollWindow ?? ""} placeholder={String(ROLL_DEFAULT[effFreq])}
                  onChange={(e) => { const v = parseInt(e.target.value, 10); setRollWindow(Number.isFinite(v) && v >= 10 ? v : null); }}
                  className={`${inputCls} mt-0.5 w-20`} data-testid="msens-roll" />
              </div>
              <div className="flex flex-col">
                <label className={lblCls} title="Factor is 'rising' when its change over this many trailing periods is positive (blank = auto)">Regime window</label>
                <input type="number" min={1} step={1} value={regimeWindow ?? ""} placeholder={String(REGIME_DEFAULT[effFreq])}
                  onChange={(e) => { const v = parseInt(e.target.value, 10); setRegimeWindow(Number.isFinite(v) && v >= 1 ? v : null); }}
                  className={`${inputCls} mt-0.5 w-20`} data-testid="msens-regime" />
              </div>
            </div>
          </details>
          <div className="flex-1" />
          {running ? (
            <button onClick={handleStop} className="text-[11px] font-bold px-4 py-1 rounded bg-rose-500/20 text-rose-300 border border-rose-500/40" data-testid="msens-stop">
              Stop ({progress.current}/{progress.total})
            </button>
          ) : (
            <button onClick={handleRun} disabled={targets.length === 0}
              className="text-[11px] font-bold px-4 py-1 rounded bg-primary text-primary-foreground disabled:opacity-50"
              data-testid="msens-run">
              Run · {targets.length} symbols
            </button>
          )}
          <AlertMeButton
            screenId="macro-sensitivity"
            route="/macro-sensitivity"
            presetKey="reit-viz:macro-sens:presets"
            defaultName={`Macro Sens · ${factorSource === "macro" ? macroId : factorTicker.trim().toUpperCase()} · ${effFreq}`}
            getSpec={() => {
              if (targets.length === 0) return { error: "Nothing in scope to screen." };
              const factorName = factorSource === "macro" ? macroId : factorTicker.trim().toUpperCase();
              return {
                spec: {
                  targets,
                  settings: { factorSource, macroId, factorTicker, factorMeta: factorMeta ?? null, effFreq, marketSym, lag, lookback, effRoll, effRegime, ...ySettings },
                  factorName, hiPctile: 90, loPctile: 10,
                },
                summary: `Every night: re-run this regression on ${targets.length} symbols${yMv.isPrice ? "" : ` (Y = change in ${yMv.label})`} and report names whose rolling β to ${factorName}${marketSym ? ` (controlling for ${marketSym})` : ""} enters the top or bottom 10% of its own history.`,
              };
            }}
            getConfig={() => { const { rows, skipped: sk, runMeta: rm, ...c } = serializeState() as any; return c; }}
            testIdPrefix="msens-alert"
          />
        </div>
        <div className="flex flex-wrap gap-1 items-center">
          <span className="text-[10px] text-muted-foreground mr-1">Quick factors:</span>
          {QUICK_FACTORS.map((q) => (
            <button key={q.id} onClick={() => { setFactorSource("macro"); setMacroId(q.id); }}
              className={`px-2 py-0.5 rounded border text-[10px] ${factorSource === "macro" && macroId === q.id ? "border-primary bg-primary/20 text-foreground" : "border-border text-muted-foreground hover:bg-muted/40"}`}
              data-testid={`msens-quick-${q.id}`}>
              {q.label}
            </button>
          ))}
        </div>

        {universePin.state && (
          <UniversePinBanner pin={universePin} liveTickers={liveTargets} testIdPrefix="msens-pin" />
        )}

        {runError && <div className="text-[11px] text-rose-400" data-testid="msens-error">{runError}</div>}

        {/* Settings apply on Run — say so when the table no longer matches them. */}
        {runMeta && results.length > 0 && !running && (() => {
          const spec = factorSource === "macro" ? `MACRO:${macroId}` : `${factorTicker.trim().toUpperCase()}:close`;
          const changed = runMeta.factorSpec !== spec || runMeta.freq !== effFreq || (runMeta.market ?? null) !== (marketSym ?? null) ||
            runMeta.lag !== lag || runMeta.lookback !== lookback || runMeta.rollWindow !== effRoll || runMeta.regimeWindow !== effRegime ||
            (runMeta.yMetric ?? "close") !== (yMv.isPrice ? "close" : yMv.metric) || (!yMv.isPrice && runMeta.yMode !== yMv.mode);
          return changed ? (
            <div className="text-[11px] text-amber-300" data-testid="msens-settings-changed">
              Settings changed since this run — the table below still shows the previous settings. Press Run to update.
            </div>
          ) : null;
        })()}

        {runMeta && results.length > 0 && (
          <div className="text-[10px] text-muted-foreground" data-testid="msens-run-meta">
            {runMeta.yMetric && <>Y <span className="text-foreground" data-testid="msens-run-y">{runMeta.yMetric} ({runMeta.yMode === "level" ? `level change, ${runMeta.yUnit || "units"}` : "% change"})</span> · </>}
            Factor <span className="text-foreground">{runMeta.factorLabel}</span> · {runMeta.freq} {runMeta.yMetric ? "changes" : "returns"} ·
            {" "}β in <span className="text-foreground">{unitLabel}</span> · market control {runMeta.market ?? "none"}
            {runMeta.lag ? ` · lag ${runMeta.lag}` : ""} · lookback {LOOKBACKS.find((l) => l.key === runMeta.lookback)?.label}
            {" "}· rolling {runMeta.rollWindow} / regime {runMeta.regimeWindow} periods · median {hasCtrl ? "β ctrl" : "β"}{" "}
            <span className={betaCls(allMedian)}>{fmtB(allMedian)}</span>
          </div>
        )}

        {/* Group summary */}
        {groups.length > 0 && (
          <div className="border border-border rounded" data-testid="msens-groups">
            <div className="flex items-center bg-card/50 border-b border-border px-2 py-1 gap-2">
              <span className="text-[11px] font-bold flex-1">By group ({hasCtrl ? "β ctrl" : "β raw"}, {unitLabel})</span>
              <select value={groupField} onChange={(e) => {
                const f = e.target.value as GroupField;
                setGroupField(f);
                setResults((prev) => prev.map((r) => {
                  const tm = metaByTicker.get(r.ticker);
                  return { ...r, group: (tm?.[f] as string) || (tm ? "—" : "Off-universe") };
                }));
              }} className={`${inputCls} py-0.5`} data-testid="msens-group-field">
                {PEER_GROUP_KEYS.map((k) => <option key={k} value={k}>{(global ? group.taxonomy : classTax).label(k)}</option>)}
              </select>
            </div>
            <div className="flex flex-wrap gap-1 p-2">
              {groups.map((g) => (
                <button key={g.group} onClick={() => cf.setAll({ ...cf.filters, group: [g.group] })}
                  className="px-2 py-1 rounded border border-border text-left hover:bg-muted/40"
                  title={`${g.n} names · median ${fmtB(g.med)} · ${g.sig} with |t| ≥ 2 — click to filter the table`}
                  data-testid={`msens-group-${g.group}`}>
                  <div className="text-[10px] text-muted-foreground truncate max-w-[180px]">{g.group}</div>
                  <div className={`text-[11px] ${betaCls(g.mean)}`}>{fmtB(g.mean)} <span className="text-muted-foreground font-normal">n={g.n}</span></div>
                </button>
              ))}
            </div>
          </div>
        )}

        {/* Results */}
        <div className="border border-border rounded">
          <div className="flex items-center bg-card/50 border-b border-border">
            <span className="flex-1 px-2 py-1 text-[11px] font-bold">
              {cfRows.length} symbol{cfRows.length === 1 ? "" : "s"}
              {skipped.length > 0 && (<span className="ml-2 text-[10px] text-muted-foreground">({skipped.length} skipped)</span>)}
              {running && <span className="ml-2 text-[10px] text-muted-foreground">running {progress.current}/{progress.total}…</span>}
            </span>
            <button onClick={exportCsv} disabled={sortedRows.length === 0}
              className="mx-2 px-2 py-0.5 rounded text-[10px] border border-border text-muted-foreground hover:text-foreground hover:bg-card/80 disabled:opacity-40 disabled:cursor-not-allowed"
              data-testid="msens-export-csv">
              CSV
            </button>
          </div>
          {results.length === 0 && !running ? (
            <div className="p-3 text-[11px] text-muted-foreground">No results yet. Pick a factor and scope, then click Run.</div>
          ) : (
            <div className="overflow-auto max-h-[70vh]" data-scroll-table="">
              <ColumnFilterBar cf={cf} shown={cfRows.length} total={results.length} className="px-2 py-1 border-b border-border" />
              <table className="w-full text-[11px]" data-testid="msens-table">
                <thead className="sticky top-0 z-20 bg-card [&_th]:bg-card">
                  <tr>
                    {(["ticker", "group", "beta", "t", "r2", "corr",
                      ...(hasCtrl ? ["betaCtrl", "tCtrl", "betaMkt", "r2Ctrl"] : []),
                      "rollNow", "rollPctile", "spark", "betaRising", "betaFalling", "n",
                    ]).map((key) => {
                      const def = MS_COLS[key];
                      const align = key === "ticker" || key === "group" || key === "spark" ? "left" : "right";
                      const label = def.header ? def.header(msCtx) : def.label;
                      const hint = def.hint?.(msCtx);
                      return (
                        <th key={key} className={`px-2 py-1 font-mono align-bottom text-${align}`} data-col={key}>
                          {key === "spark" ? (
                            <Hinted id={`msens-col-${key}`} hint={hint} span><span>{label}</span></Hinted>
                          ) : (
                            <SortHeader label={label} hint={hint} hintId={`msens-col-${key}`} columnKey={key} sort={sort} align={align}
                              filter={<ColumnFilterButton cf={cf} columnKey={key} rows={results} />} />
                          )}
                        </th>
                      );
                    })}
                    <th className="px-2 py-1" />
                  </tr>
                </thead>
                <tbody>
                  {sortedRows.length === 0 && results.length > 0 && (
                    <tr><td colSpan={20} className="px-2 py-2 text-muted-foreground">No rows match the column filters.</td></tr>
                  )}
                  {rowsPager.shown.map((r) => (
                    <tr key={r.ticker} className="border-t border-border hover:bg-card/40" data-testid={`msens-row-${r.ticker}`}>
                      <td className="px-2 py-1 font-bold whitespace-nowrap" title={r.name}>
                        {r.ticker}
                        <OpenInChartsButton ticker={r.ticker} source="Macro Sensitivity" className="ml-1.5"
                          testId={`msens-open-charts-${r.ticker}`} />
                        {staleCutoff && r.end < staleCutoff && (
                          <span className="ml-1 px-1 rounded text-[9px] font-normal bg-amber-500/20 text-amber-300 border border-amber-500/40"
                            title={`Price data ends ${r.end}; every value on this row (including "now") is as of that date`}
                            data-testid={`msens-stale-${r.ticker}`}>
                            to {r.end}
                          </span>
                        )}
                      </td>
                      <td className="px-2 py-1 text-muted-foreground truncate max-w-[160px]" title={r.group}>{r.group}</td>
                      <td className={`px-2 py-1 text-right ${betaCls(r.beta, r.t)}`}>{fmtB(r.beta)}</td>
                      <td className="px-2 py-1 text-right">{fmtN(r.t, 1)}</td>
                      <td className="px-2 py-1 text-right">{(r.r2 * 100).toFixed(0)}%</td>
                      <td className="px-2 py-1 text-right">{fmtB(r.corr)}</td>
                      {hasCtrl && (<>
                        <td className={`px-2 py-1 text-right ${betaCls(r.betaCtrl, r.tCtrl)}`}>{fmtB(r.betaCtrl)}</td>
                        <td className="px-2 py-1 text-right">{fmtN(r.tCtrl, 1)}</td>
                        <td className="px-2 py-1 text-right">{fmtN(r.betaMkt)}</td>
                        <td className="px-2 py-1 text-right">{r.r2Ctrl == null ? "—" : `${(r.r2Ctrl * 100).toFixed(0)}%`}</td>
                      </>)}
                      <td className={`px-2 py-1 text-right ${betaCls(r.rollNow)}`}>{fmtB(r.rollNow)}</td>
                      <td className="px-2 py-1 text-right">{r.rollPctile == null ? "—" : `${r.rollPctile.toFixed(0)}`}</td>
                      <td className="px-2 py-1" title={r.rollMin == null ? "" : `${r.sparkStart} → ${r.sparkEnd} · min ${fmtB(r.rollMin)} · median ${fmtB(r.rollMed)} · max ${fmtB(r.rollMax)}`}>
                        <Spark values={r.spark} now={r.rollNow} />
                      </td>
                      <td className={`px-2 py-1 text-right ${betaCls(r.betaRising)}`} title={`${r.nRising} periods`}>{fmtB(r.betaRising)}</td>
                      <td className={`px-2 py-1 text-right ${betaCls(r.betaFalling)}`} title={`${r.nFalling} periods`}>{fmtB(r.betaFalling)}</td>
                      <td className="px-2 py-1 text-right text-muted-foreground" title={`${r.start} → ${r.end}`}>{r.n}</td>
                      <td className="px-2 py-1 whitespace-nowrap">
                        <button onClick={() => openCorrelation(r.ticker)} disabled={running || !runMeta}
                          className="text-[10px] px-1.5 py-0.5 rounded border border-sky-500/40 text-sky-300 bg-sky-500/10 enabled:hover:bg-sky-500/25 mr-1 disabled:opacity-40 disabled:cursor-not-allowed"
                          title={running ? MID_RUN_TITLE : "Open this stock vs the factor on the Correlation page in Sensitivity mode (same change measure, frequency, lookback, lag and rolling window as this table). Its β is this table's factor-only β; its rolling β matches this table's when there's no market control."}
                          data-testid={`msens-corr-${r.ticker}`}>
                          Corr →
                        </button>
                        <button onClick={() => sendConfigToCharts({ ticker: r.ticker, label: "Macro sensitivity", source: "research:macrosens", indicators: [] }, { keepSignals: true })}
                          disabled={running}
                          className="text-[10px] px-1.5 py-0.5 rounded border border-border text-muted-foreground enabled:hover:text-foreground enabled:hover:bg-muted/40 disabled:opacity-40 disabled:cursor-not-allowed"
                          title={running ? MID_RUN_TITLE : undefined}
                          data-testid={`msens-chart-${r.ticker}`}>
                          Chart →
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <PagedRowsBar pager={rowsPager} testId="msens-pager" />
            </div>
          )}
        </div>

        {skipped.length > 0 && (
          <details className="text-[10px] text-muted-foreground">
            <summary className="cursor-pointer">Skipped ({skipped.length})</summary>
            <ul className="mt-1 pl-4 list-disc">
              {skipped.map((s, idx) => (<li key={idx}>{s.ticker}: {s.reason}</li>))}
            </ul>
          </details>
        )}

        <details className="text-[10px] text-muted-foreground">
          <summary className="cursor-pointer">How to read this</summary>
          <div className="mt-1 space-y-1 max-w-4xl">
            <p><b>β raw</b> answers "when the factor moved, how much did the stock move?" For REITs vs the 10Y, part of that is the equity market: yields and stocks often move together. <b>β ctrl</b> holds the market's return constant, so it isolates the rate effect. For REITs, a REIT ETF (VNQ) as the control isolates each name's rate sensitivity relative to the REIT group.</p>
            <p><b>Example:</b> β ctrl −8 vs DGS10 means the stock has lagged by about 8% for each +100bp rise in the 10Y, beyond what its market beta explains.</p>
            <p><b>Frequency:</b> weekly returns cut the noise from closing-time mismatches and stale daily marks without losing much history. Monthly and quarterly factors (CPI, payrolls, GDP) run at their own frequency; use Lag 1 for releases that come out after the period ends.</p>
            <p><b>Rolling β history</b> uses all available data, not just the lookback. The percentile shows whether today's sensitivity is unusual for this name. <b>β rising / β falling</b> split the lookback by whether the factor rose or fell over the trailing regime window. A big gap between them means the sensitivity is asymmetric.</p>
            <p>t-stats are plain OLS (no autocorrelation correction), so read |t| ≥ 2 as indicative, not definitive.</p>
          </div>
        </details>
      </div>
    </div>
  );
}
