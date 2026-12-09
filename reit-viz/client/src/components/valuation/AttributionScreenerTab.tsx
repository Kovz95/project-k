// Attribution tab of the Valuation Screener (docs/valuation-pairs-consolidation-plan.md X4):
// the former pages/AttributionScreener.tsx body, verbatim except that the scope row
// (classification / search / manual / geo / basket) is the shell's shared scope.
// Alert screen id, templates store, workspace key, hand-off key and testids unchanged.
// Attribution Screener: screen the whole scope by what drove each stock's move
// (multiple re-rating vs estimate revisions), and study how stocks traded
// after an attribution condition triggered.
//
//  - Screen: every name's trailing-window decomposition today, how unusual it
//    is vs its own history and its peers, its attribution state, and what
//    forward returns followed that state in the past. Quick screens filter it.
//  - Study: a user condition (fields + states) is triggered on every past
//    date across the scope; forward returns are pooled and measured vs peers,
//    vs the scope, vs the name's own drift, or absolute.
//
// Series load on the main thread (lib/attribution loadBasisAligned); all the
// math runs in workers/attributionScreen.worker.ts (kernel:
// lib/attributionScreen.ts).

import { useBasisFamilies } from "@/lib/useBasisFamilies";
import type { ScreenerScope } from "@/components/valuation/screenerScope";
import { ALL_CLASS_KEYS, getClassTaxonomy, visibleClassKey, type ClassKey } from "@/lib/classTaxonomy";
import { useState, useEffect, useMemo, useRef, useCallback } from "react";
import {
  ResponsiveContainer, ComposedChart, Area, Line, XAxis, YAxis, Tooltip, ReferenceLine, BarChart, Bar,
} from "recharts";
import { CartesianGrid } from "recharts";
import { useChartTheme, guardLine } from "@/lib/chartTheme";
import { type TickerMeta } from "@/lib/fetchWorkbookTickers";
import { loadBasisAligned, attributionChartMetrics, BASIS_FAMILIES, BASIS_PERIODS, type AlignedData, type BasisMode, type BasisPeriod } from "@/lib/attribution";
import { ATTR_STATES, ATTR_STATE_LABELS, type AttrState } from "@/lib/attributionBacktest";
import {
  ATTR_FIELDS, ATTR_MEASURES, ATTR_PRESETS, describeCondition,
  type AttrClause, type AttrCondition, type AttrField, type AttrMeasure, type AttrSeriesInput,
  type ScreenRow, type StudyParams, type StudyResult, type FwdStats, type BreakdownRow,
} from "@/lib/attributionScreen";
import { AttrEngineClient } from "@/lib/attributionScreenClient";
import { useRollAdjust, ROLL_ADJUST_HELP } from "@/lib/useRollAdjust";
import { navigateToTicker } from "@/lib/navigateToTicker";
import { sendConfigToCharts } from "@/lib/chartIndicatorHandoff";
import { OpenInChartsButton } from "@/components/OpenInChartsButton";
import { useWorkspaceState } from "@/lib/workspaceState";
import { useWorkspaceTab } from "@/lib/workspaceContext";
import { useTableSort, SortHeader } from "@/lib/useTableSort";
import { ColHead } from "@/components/ColHead";
import type { Hint } from "@/lib/hints/types";
import { G, GH } from "@/lib/columns/glossary";
import { PagePresets } from "@/components/PagePresets";
import { useUniversePin } from "@/lib/universePin";
import { UniversePinBanner } from "@/components/UniversePinBanner";
import { AlertMeButton } from "@/components/AlertMeButton";
import { useColumnFilters, type FilterColumn } from "@/lib/columnFilters";
import { ColumnFilterBar, ColumnFilterButton } from "@/components/ColumnFilter";
import { ValuationAsOfChip, ValuationRowMark } from "@/components/ValuationAsOf";
import { asOfCsvCols, useValuationAsOf } from "@/lib/valuationAsOf";
import { onDataCleared } from "@/lib/dataCaches";
import ClassificationFilters, {
  emptyClassFilters, applyClassFilters, serializeClassFilters, deserializeClassFilters, type ClassFilters,
} from "@/components/ClassificationFilters";

/** Attribution page pick-up key (read in Attribution.tsx). */
export const ATTR_HANDOFF_KEY = "reit-viz:attr-handoff";

// ─── Constants ───────────────────────────────────────────────────────────────

type GroupField = ClassKey;
type Tab = "screen" | "study";

const WINDOWS = [
  { days: 21, label: "1M" }, { days: 63, label: "3M" }, { days: 126, label: "6M" }, { days: 252, label: "1Y" },
];
const HORIZONS = [
  { days: 21, label: "1M" }, { days: 63, label: "3M" }, { days: 126, label: "6M" }, { days: 252, label: "1Y" },
];
const LOOKBACKS = [
  { key: "5y", label: "5Y", years: 5 }, { key: "10y", label: "10Y", years: 10 }, { key: "all", label: "All", years: null as number | null },
];
const PERIODS = BASIS_PERIODS;
const winLabel = (d: number) => WINDOWS.find((w) => w.days === d)?.label ?? `${d}d`;
const horLabel = (d: number) => HORIZONS.find((w) => w.days === d)?.label ?? `${d}d`;

function lookbackStart(key: string): string {
  const lb = LOOKBACKS.find((l) => l.key === key);
  if (!lb || lb.years == null) return "";
  const d = new Date();
  d.setUTCFullYear(d.getUTCFullYear() - lb.years);
  return d.toISOString().slice(0, 10);
}

const STATE_SHORT: Record<AttrState, string> = {
  "rev-rally": "Rev rally",
  "compression": "Compression",
  "rerate-rally": "Re-rate rally",
  "derate-selloff": "De-rate selloff",
  "rev-selloff": "Rev selloff",
  "mixed": "Mixed",
};
const STATE_CLS: Record<AttrState, string> = {
  "rev-rally": "text-emerald-300 border-emerald-500/40 bg-emerald-500/10",
  "compression": "text-sky-300 border-sky-500/40 bg-sky-500/10",
  "rerate-rally": "text-amber-300 border-amber-500/40 bg-amber-500/10",
  "derate-selloff": "text-violet-300 border-violet-500/40 bg-violet-500/10",
  "rev-selloff": "text-rose-300 border-rose-500/40 bg-rose-500/10",
  "mixed": "text-muted-foreground border-border bg-muted/20",
};

const fmtP = (v: number | null | undefined, d = 1) =>
  v == null || !Number.isFinite(v) ? "—" : `${v >= 0 ? "+" : ""}${v.toFixed(d)}%`;
const fmtN = (v: number | null | undefined, d = 0) => (v == null || !Number.isFinite(v) ? "—" : v.toFixed(d));
const sgnCls = (v: number | null | undefined) =>
  v == null || !Number.isFinite(v) || v === 0 ? "text-muted-foreground" : v > 0 ? "text-emerald-400" : "text-rose-400";
const pctileCls = (v: number | null | undefined) =>
  v == null ? "text-muted-foreground" : v <= 10 ? "text-rose-300 font-bold" : v >= 90 ? "text-emerald-300 font-bold" : "";

function evalCond(row: ScreenRow, c: AttrCondition): boolean {
  if (c.states.length && (!row.state || !c.states.includes(row.state))) return false;
  for (const cl of c.clauses) {
    const v = row.values[cl.field];
    if (v == null) return false;
    if (cl.op === "gte" ? v < cl.value : v > cl.value) return false;
  }
  return c.clauses.length > 0 || c.states.length > 0;
}

function sanitizeCond(raw: any): AttrCondition | null {
  if (!raw || typeof raw !== "object") return null;
  const fieldKeys = new Set(ATTR_FIELDS.map((f) => f.key));
  const clauses: AttrClause[] = Array.isArray(raw.clauses)
    ? raw.clauses.filter((c: any) => c && fieldKeys.has(c.field) && (c.op === "gte" || c.op === "lte") && Number.isFinite(c.value))
      .map((c: any) => ({ field: c.field, op: c.op, value: c.value }))
    : [];
  const states: AttrState[] = Array.isArray(raw.states) ? raw.states.filter((s: any) => ATTR_STATES.includes(s)) : [];
  return { clauses, states };
}

function downloadCsv(lines: string[], filename: string) {
  const blob = new Blob([lines.join("\n")], { type: "text/csv" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

/** Study result slimmed for session storage (events and histograms capped). */
function slimStudy(r: StudyResult | null): StudyResult | null {
  if (!r) return null;
  const dist = Object.fromEntries(Object.entries(r.dist).map(([m, hs]) => [m, hs.map((v) => v.slice(0, 2000))])) as StudyResult["dist"];
  return { ...r, events: r.events.slice(0, 300), dist, byTicker: r.byTicker.slice(0, 400) };
}

// ─── Small visual pieces ─────────────────────────────────────────────────────

function SplitBar({ mult, est }: { mult: number | null; est: number | null }) {
  if (mult == null || est == null) return <span className="text-muted-foreground">—</span>;
  const a = Math.abs(mult), b = Math.abs(est), s = a + b || 1;
  const W = 56;
  return (
    <svg width={W} height={8} className="inline-block align-middle" aria-label={`multiple ${mult.toFixed(1)}%, estimate ${est.toFixed(1)}%`}>
      <rect x={0} y={0} width={(a / s) * W} height={8} fill={mult >= 0 ? "#38bdf8" : "#0c4a6e"} />
      <rect x={(a / s) * W} y={0} width={(b / s) * W} height={8} fill={est >= 0 ? "#fbbf24" : "#78350f"} />
    </svg>
  );
}

function StateChip({ state }: { state: AttrState | null }) {
  if (!state) return <span className="text-muted-foreground">—</span>;
  return (
    <span className={`px-1.5 py-0.5 rounded border text-[10px] whitespace-nowrap ${STATE_CLS[state]}`} title={ATTR_STATE_LABELS[state].thesis}>
      {STATE_SHORT[state]}
    </span>
  );
}

function buildHistogram(vals: number[], bins = 30) {
  if (vals.length < 2) return [];
  const s = [...vals].sort((a, b) => a - b);
  // Clip the tails at the 1st / 99th percentile so one outlier can't squash the bars.
  const lo = s[Math.floor(s.length * 0.01)], hi = s[Math.ceil(s.length * 0.99) - 1];
  if (!(hi > lo)) return [];
  const w = (hi - lo) / bins;
  const out = Array.from({ length: bins }, (_, i) => ({ lo: lo + i * w, hi: lo + (i + 1) * w, mid: lo + (i + 0.5) * w, count: 0 }));
  for (const v of vals) {
    const k = Math.min(bins - 1, Math.max(0, Math.floor((v - lo) / w)));
    out[k].count++;
  }
  return out;
}

// ─── Column filters ──────────────────────────────────────────────────────────

const v = (r: ScreenRow, k: AttrField) => r.values[k];
const fieldHead = (k: AttrField) => ATTR_FIELDS.find((f) => f.key === k)!.header;
// Screen table headers that aren't ATTR_FIELDS (docs/plain-english-headers-plan.md C3).
// The forward-return ones get the live horizon in the header (screenHead below);
// the filter labels carry the same words without it.
const SCREEN_HEAD = {
  ticker: "Ticker", group: "Group", basis: "Basis", split: "Move split", state: "Driver state",
  stateDays: "Days in driver state",
  ownMed: "This name: median fwd", ownHit: "This name: % up", ownN: "This name: # dates",
  allMed: "All names: median fwd", allHit: "All names: % up",
} as const;
const SCREEN_COLUMNS: FilterColumn<ScreenRow>[] = [
  { key: "ticker", type: "text", label: SCREEN_HEAD.ticker, get: (r) => r.ticker },
  { key: "group", type: "cat", label: SCREEN_HEAD.group, get: (r) => r.group },
  { key: "basis", type: "cat", label: SCREEN_HEAD.basis, get: (r) => r.basis },
  { key: "tot", type: "num", label: fieldHead("tot"), get: (r) => v(r, "tot") },
  { key: "mult", type: "num", label: fieldHead("mult"), get: (r) => v(r, "mult") },
  { key: "est", type: "num", label: fieldHead("est"), get: (r) => v(r, "est") },
  { key: "multShare", type: "num", label: `${fieldHead("multShare")} (0–100)`, get: (r) => v(r, "multShare") },
  { key: "state", type: "cat", label: SCREEN_HEAD.state, get: (r) => (r.state ? STATE_SHORT[r.state] : null) },
  { key: "stateDays", type: "num", label: SCREEN_HEAD.stateDays, get: (r) => r.stateDays },
  { key: "multPct", type: "num", label: fieldHead("multPct"), get: (r) => v(r, "multPct") },
  { key: "estPct", type: "num", label: fieldHead("estPct"), get: (r) => v(r, "estPct") },
  { key: "levelPct", type: "num", label: fieldHead("levelPct"), get: (r) => v(r, "levelPct") },
  { key: "multVsPeers", type: "num", label: fieldHead("multVsPeers"), get: (r) => v(r, "multVsPeers") },
  { key: "estVsPeers", type: "num", label: fieldHead("estVsPeers"), get: (r) => v(r, "estVsPeers") },
  { key: "ownMed", type: "num", label: `${SCREEN_HEAD.ownMed} (%)`, get: (r) => r.own?.median ?? null },
  { key: "ownHit", type: "num", label: SCREEN_HEAD.ownHit, get: (r) => r.own?.hit ?? null },
  { key: "ownN", type: "num", label: SCREEN_HEAD.ownN, get: (r) => r.own?.n ?? null },
  { key: "allMed", type: "num", label: `${SCREEN_HEAD.allMed} (%)`, get: (r) => r.all?.median ?? null },
  { key: "allHit", type: "num", label: SCREEN_HEAD.allHit, get: (r) => r.all?.hit ?? null },
];
const screenSortValue = (r: ScreenRow, key: string): number | string | null => {
  switch (key) {
    case "ticker": return r.ticker;
    case "group": return r.group;
    case "basis": return r.basis;
    case "state": return r.state ? STATE_SHORT[r.state] : null;
    case "stateDays": return r.stateDays;
    case "ownMed": return r.own?.median ?? null;
    case "ownHit": return r.own?.hit ?? null;
    case "ownN": return r.own?.n ?? null;
    case "allMed": return r.all?.median ?? null;
    case "allHit": return r.all?.hit ?? null;
    default: return r.values[key as AttrField] ?? null;
  }
};

// ─── Component ───────────────────────────────────────────────────────────────

/** Attribution tab of the Valuation Screener — the former Attribution Screener page
 *  body; the scope row now lives in the shell (shared with the P/D tab). */
export function AttributionScreenerTab({ scope }: { scope: ScreenerScope }) {
  // ── Scope (shared; owned by pages/ValuationScreener). Snapshots / presets still
  // carry classFilters / search / manual names and restore them into the shared scope.
  const { allTickers, filteredPool, classFilters, setClassFilters, search, setSearch, manualTickers, setManualTickers, geo, basketScope } = scope;
  // A template's exact saved list replaces the shared scope, taken from the whole workbook (lib/universePin).
  const universePin = useUniversePin();
  const liveTargets = useMemo(() => filteredPool.map((t: TickerMeta) => t.ticker), [filteredPool]);
  const poolTickers = useMemo(() => allTickers.map((t: TickerMeta) => t.ticker), [allTickers]);
  const targets = useMemo(
    () => (universePin.exact ? universePin.pick(poolTickers, (t) => t) : liveTargets),
    [universePin.exact, universePin.pick, poolTickers, liveTargets],
  );
  const metaByTicker = useMemo(() => new Map(allTickers.map((t) => [t.ticker, t])), [allTickers]);

  // ── Config
  const [basisMode, setBasisMode] = useState<BasisMode>("auto");
  const [basisPeriod, setBasisPeriod] = useState<BasisPeriod>("FY2");
  const basisFamilies = useBasisFamilies();
  const [rollAdj, setRollAdj] = useRollAdjust();
  const [windowDays, setWindowDays] = useState(63);
  const [threshold, setThreshold] = useState(0.6);
  const [horizon, setHorizon] = useState(63);
  const [measure, setMeasure] = useState<AttrMeasure>("peers");
  const [lookback, setLookback] = useState("all");
  const [groupField, setGroupField] = useState<GroupField>("subindustry");
  const [tab, setTab] = useState<Tab>("screen");
  const [screenPreset, setScreenPreset] = useState("");
  const [cond, setCond] = useState<AttrCondition>(ATTR_PRESETS[0].cond);
  const [condLabel, setCondLabel] = useState(ATTR_PRESETS[0].label);
  const [cooldown, setCooldown] = useState(21);
  const [edgeOnly, setEdgeOnly] = useState(true);
  const [breakdownTab, setBreakdownTab] = useState<"group" | "ticker" | "year">("group");
  const [eventTicker, setEventTicker] = useState("");
  const [showStale, setShowStale] = useState(false);

  // ── Data / results
  const clientRef = useRef<AttrEngineClient | null>(null);
  const getClient = () => (clientRef.current ??= new AttrEngineClient());
  useEffect(() => () => { clientRef.current?.dispose(); clientRef.current = null; }, []);
  const alignedRef = useRef<Map<string, { basis: string; aligned: AlignedData }>>(new Map());
  const [loadedSig, setLoadedSig] = useState("");
  useEffect(() => onDataCleared(() => setLoadedSig("")), []); // new prices under an open page: Load reads them
  const [loadedInfo, setLoadedInfo] = useState<{ n: number; skipped: string[]; maxDate: string; basisMix: string } | null>(null);
  const [loading, setLoading] = useState(false);
  const [progress, setProgress] = useState({ done: 0, total: 0 });
  const [computing, setComputing] = useState(false);
  const [screenRows, setScreenRows] = useState<ScreenRow[]>([]);
  const [screenMaxDate, setScreenMaxDate] = useState("");
  const [study, setStudy] = useState<StudyResult | null>(null);
  const [studyParams, setStudyParams] = useState<StudyParams | null>(null);
  const [studyLabel, setStudyLabel] = useState("");
  const [error, setError] = useState<string | null>(null);
  const cancelRef = useRef(false);

  const dataSig = `${basisMode}|${basisPeriod}|${rollAdj ? "roll" : "raw"}|${targets.join(",")}`;
  const dataReady = loadedSig === dataSig && alignedRef.current.size > 0;
  const startDate = useMemo(() => lookbackStart(lookback), [lookback]);

  const cf = useColumnFilters(SCREEN_COLUMNS, { persistKey: "attr-screener" });

  // ── Persistence
  const configState = useCallback(() => ({
    classFiltersSer: serializeClassFilters(classFilters),
    search, manualTickers: [...manualTickers],
    basisMode, basisPeriod, windowDays, threshold, horizon, measure, lookback, groupField,
    tab, screenPreset, cond, condLabel, cooldown, edgeOnly,
    colFilters: cf.filters,
  }), [classFilters, search, manualTickers, basisMode, basisPeriod, windowDays, threshold, horizon, measure,
    lookback, groupField, tab, screenPreset, cond, condLabel, cooldown, edgeOnly, cf.filters]);

  const hydrateConfig = useCallback((s: any) => {
    if (!s || typeof s !== "object") return;
    if (s.classFiltersSer) setClassFilters(deserializeClassFilters(s.classFiltersSer));
    if (typeof s.search === "string") setSearch(s.search);
    if (Array.isArray(s.manualTickers)) setManualTickers(new Set(s.manualTickers.filter((t: any) => typeof t === "string")));
    if (s.basisMode === "auto" || BASIS_FAMILIES.includes(s.basisMode)) setBasisMode(s.basisMode);
    if (PERIODS.includes(s.basisPeriod)) setBasisPeriod(s.basisPeriod);
    const num = (x: any) => typeof x === "number" && Number.isFinite(x);
    if (num(s.windowDays) && s.windowDays >= 5) setWindowDays(s.windowDays);
    if (num(s.threshold) && s.threshold >= 0.5 && s.threshold < 1) setThreshold(s.threshold);
    if (num(s.horizon) && s.horizon >= 1) setHorizon(s.horizon);
    if (ATTR_MEASURES.some((m) => m.key === s.measure)) setMeasure(s.measure);
    if (LOOKBACKS.some((l) => l.key === s.lookback)) setLookback(s.lookback);
    if (ALL_CLASS_KEYS.includes(s.groupField)) setGroupField(s.groupField);
    if (s.tab === "screen" || s.tab === "study") setTab(s.tab);
    if (typeof s.screenPreset === "string") setScreenPreset(s.screenPreset);
    const c = sanitizeCond(s.cond);
    if (c) setCond(c);
    if (typeof s.condLabel === "string") setCondLabel(s.condLabel);
    if (num(s.cooldown) && s.cooldown >= 1) setCooldown(s.cooldown);
    if (typeof s.edgeOnly === "boolean") setEdgeOnly(s.edgeOnly);
    if (s.colFilters !== undefined) cf.setAll(s.colFilters);
  }, [cf.setAll]);

  const serializeSession = useCallback(() => ({
    ...configState(),
    screenRows, screenMaxDate,
    study: slimStudy(study), studyParams, studyLabel,
    universePin: universePin.serialize(),
  }), [configState, screenRows, screenMaxDate, study, studyParams, studyLabel, universePin.serialize]);
  const hydrateSession = useCallback((s: any) => {
    if (!s || typeof s !== "object") return;
    hydrateConfig(s);
    if (Array.isArray(s.screenRows)) setScreenRows(s.screenRows);
    if (typeof s.screenMaxDate === "string") setScreenMaxDate(s.screenMaxDate);
    if (s.study && typeof s.study === "object" && Array.isArray(s.study.horizons)) setStudy(s.study);
    if (s.studyParams && typeof s.studyParams === "object") setStudyParams(s.studyParams);
    if (typeof s.studyLabel === "string") setStudyLabel(s.studyLabel);
    if ("universePin" in s) universePin.hydrate(s.universePin);
  }, [hydrateConfig, universePin.hydrate]);
  useWorkspaceState("attribution-screener", serializeSession, hydrateSession);

  const serializeWorkspace = useCallback(() => ({
    ...configState(),
    basketId: basketScope.basketId,
    geoNations: [...geo.state.nations],
    geoExchanges: [...geo.state.exchanges],
    universePin: universePin.serialize(),
  }), [configState, basketScope.basketId, geo.state.nations, geo.state.exchanges, universePin.serialize]);
  const restoreWorkspace = useCallback((s: any) => {
    if (!s || typeof s !== "object") return;
    hydrateConfig(s);
    if (typeof s.basketId === "string") basketScope.setBasketId(s.basketId);
    if (Array.isArray(s.geoNations)) geo.setNations(new Set(s.geoNations.filter((x: any) => typeof x === "string")));
    if (Array.isArray(s.geoExchanges)) geo.setExchanges(new Set(s.geoExchanges.filter((x: any) => typeof x === "string")));
    if ("universePin" in s) universePin.hydrate(s.universePin);
  }, [hydrateConfig, basketScope.setBasketId, geo.setNations, geo.setExchanges, universePin.hydrate]);
  useWorkspaceTab("attribution-screener", serializeWorkspace, restoreWorkspace);

  // ── Load series into the engine
  const groupOf = useCallback((ticker: string) => {
    const tm = metaByTicker.get(ticker);
    return (tm?.[groupField] as string) || "—";
  }, [metaByTicker, groupField]);

  const pushToEngine = useCallback(async () => {
    const inputs: AttrSeriesInput[] = [];
    for (const [ticker, { basis, aligned }] of alignedRef.current) {
      inputs.push({ ticker, group: groupOf(ticker), basis, ...aligned });
    }
    await getClient().load(inputs);
  }, [groupOf]);

  const loadData = useCallback(async (): Promise<boolean> => {
    if (!targets.length) return false;
    cancelRef.current = false;
    setError(null);
    setLoading(true);
    setProgress({ done: 0, total: targets.length });
    const map = new Map<string, { basis: string; aligned: AlignedData }>();
    const skipped: string[] = [];
    const queue = [...targets];
    let done = 0, lastFlush = 0;
    await Promise.all(Array.from({ length: Math.min(8, queue.length) }, async () => {
      while (queue.length && !cancelRef.current) {
        const t = queue.shift()!;
        try {
          const res = await loadBasisAligned(t, basisMode, basisPeriod);
          if (res && res.aligned.dates.length > windowDays + 20) map.set(t, { basis: `${res.basis} ${basisPeriod}`, aligned: res.aligned });
          else skipped.push(t);
        } catch { skipped.push(t); }
        done++;
        const now = performance.now();
        if (now - lastFlush > 250) { lastFlush = now; setProgress({ done, total: targets.length }); }
      }
    }));
    setLoading(false);
    if (cancelRef.current) return false;
    alignedRef.current = map;
    let maxDate = "";
    const mix = new Map<string, number>();
    for (const { basis, aligned } of map.values()) {
      const d = aligned.dates[aligned.dates.length - 1];
      if (d > maxDate) maxDate = d;
      mix.set(basis, (mix.get(basis) ?? 0) + 1);
    }
    setLoadedInfo({
      n: map.size, skipped, maxDate,
      basisMix: [...mix.entries()].sort((a, b) => b[1] - a[1]).map(([b, n]) => `${b} ×${n}`).join(", "),
    });
    if (!map.size) { setError("No name in scope has both price and estimate data for this basis."); return false; }
    await pushToEngine();
    setLoadedSig(dataSig);
    return true;
  }, [targets, basisMode, basisPeriod, windowDays, pushToEngine, dataSig]);

  // Group field changes re-tag the loaded series (no refetch).
  const lastGroupField = useRef(groupField);
  useEffect(() => {
    if (lastGroupField.current === groupField) return;
    lastGroupField.current = groupField;
    if (alignedRef.current.size) pushToEngine().then(() => setEngineGen((g) => g + 1));
  }, [groupField, pushToEngine]);
  const [engineGen, setEngineGen] = useState(0);

  // ── Screen (recomputed whenever settings change while data is loaded)
  const runScreen = useCallback(async () => {
    setComputing(true);
    try {
      const res = await getClient().screen({ window: windowDays, shareThreshold: threshold, horizon, measure, startDate });
      setScreenRows(res.rows);
      setScreenMaxDate(res.maxDate);
    } catch (e: any) {
      setError(`Screen failed: ${e?.message ?? e}`);
    } finally {
      setComputing(false);
    }
  }, [windowDays, threshold, horizon, measure, startDate]);

  useEffect(() => {
    if (!dataReady) return;
    const id = setTimeout(() => { runScreen(); }, 120);
    return () => clearTimeout(id);
  }, [dataReady, runScreen, engineGen]);

  const handleLoad = useCallback(async () => {
    await loadData();
  }, [loadData]);

  // ── Study
  const studyHorizons = useMemo(() => [...new Set([21, 63, 126, horizon])].sort((a, b) => a - b), [horizon]);
  const runStudy = useCallback(async (c: AttrCondition = cond, label: string = condLabel) => {
    if (!c.clauses.length && !c.states.length) { setError("Add at least one condition or state."); return; }
    setError(null);
    if (!dataReady) {
      const ok = await loadData();
      if (!ok) return;
    }
    const params: StudyParams = {
      window: windowDays, shareThreshold: threshold, cond: c, horizons: studyHorizons,
      cooldown, edgeOnly, startDate, maxEvents: 3000,
    };
    setComputing(true);
    try {
      const res = await getClient().study(params);
      setStudy(res);
      setStudyParams(params);
      setStudyLabel(label);
      setEventTicker("");
    } catch (e: any) {
      setError(`Study failed: ${e?.message ?? e}`);
    } finally {
      setComputing(false);
    }
  }, [cond, condLabel, dataReady, loadData, windowDays, threshold, studyHorizons, cooldown, edgeOnly, startDate]);

  const studyPreset = useCallback((key: string) => {
    const p = ATTR_PRESETS.find((x) => x.key === key);
    if (!p) return;
    setCond(p.cond);
    setCondLabel(p.label);
    setTab("study");
    runStudy(p.cond, p.label);
  }, [runStudy]);

  const showTriggersOnChart = useCallback(async (ticker: string) => {
    if (!studyParams) return;
    try {
      const dates = dataReady ? await getClient().triggers(ticker, studyParams)
        : (study?.events ?? []).filter((e) => e.ticker === ticker).map((e) => e.date);
      // Research view: price (where the triggers are) + the basis multiple and
      // estimate it was decomposed into, each in its own pane.
      const basis = await loadBasisAligned(ticker, basisMode, basisPeriod).catch(() => null);
      const legs = basis ? attributionChartMetrics(basis.basis, basisPeriod) : {};
      const extraSeries = [legs.multiple, legs.estimate].filter((m): m is string => !!m).map((metric) => ({ kind: "metric" as const, metric }));
      sendConfigToCharts({
        ticker,
        label: `Attribution · ${studyLabel || "custom"} · ${winLabel(studyParams.window)} · ${dates.length} triggers`,
        source: "research:attrscreen",
        indicators: [],
        extraSeries,
        signals: dates.map((d) => ({ date: d, direction: "up", label: studyLabel || "Attribution trigger" })),
      });
    } catch { navigateToTicker(ticker); }
  }, [studyParams, dataReady, study, studyLabel, basisMode, basisPeriod]);

  const openInAttribution = useCallback((ticker: string) => {
    try {
      sessionStorage.setItem(ATTR_HANDOFF_KEY, JSON.stringify({
        ticker, basisMode, basisPeriod, rollingDays: windowDays, windowDays: 1260,
      }));
    } catch { /* storage full */ }
    window.location.hash = "#/attribution";
  }, [basisMode, basisPeriod, windowDays]);

  // ── Screen table pipeline: quick screen → column filters → sort
  const presetObj = ATTR_PRESETS.find((p) => p.key === screenPreset) ?? null;
  // Names whose data ended 30+ days before the freshest name are hidden unless
  // asked for: their "today" is stale and flat estimates fake 100% mult shares.
  const staleCutoff = useMemo(() => {
    if (!screenMaxDate) return "";
    const d = new Date(`${screenMaxDate}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() - 30);
    return d.toISOString().slice(0, 10);
  }, [screenMaxDate]);
  const staleCount = useMemo(() => (staleCutoff ? screenRows.filter((r) => r.date < staleCutoff).length : 0), [screenRows, staleCutoff]);
  const liveRows = useMemo(
    () => (showStale || !staleCutoff ? screenRows : screenRows.filter((r) => r.date >= staleCutoff)),
    [screenRows, showStale, staleCutoff],
  );
  const presetCounts = useMemo(
    () => Object.fromEntries(ATTR_PRESETS.map((p) => [p.key, liveRows.filter((r) => evalCond(r, p.cond)).length])),
    [liveRows],
  );
  const baseRows = useMemo(() => (presetObj ? liveRows.filter((r) => evalCond(r, presetObj.cond)) : liveRows), [liveRows, presetObj]);
  const cfRows = useMemo(() => cf.apply(baseRows), [cf.apply, baseRows]);
  const sort = useTableSort<ScreenRow>("multShare", "desc", "desc", "attr-screener");
  const sortedRows = sort.apply(cfRows, screenSortValue);

  const asOfData = useValuationAsOf();
  const exportScreen = () => {
    const asOfCols = asOfCsvCols(asOfData);
    const head = ["symbol", "group", "basis", "date", "state", "days_in_state", ...ATTR_FIELDS.map((f) => f.key), "own_n", "own_median", "own_hit", "all_n", "all_median", "all_hit", ...asOfCols.headers];
    const q = (s: string) => `"${s.replace(/"/g, '""')}"`;
    const x = (n: number | null | undefined) => (n == null || !Number.isFinite(n) ? "" : n.toFixed(3));
    downloadCsv([
      `# attribution screener | window ${winLabel(windowDays)} | basis ${basisMode} ${basisPeriod} | fwd ${horLabel(horizon)} ${measure} | history ${lookback}${presetObj ? ` | screen: ${presetObj.label}` : ""}`,
      head.join(","),
      ...sortedRows.map((r) => [
        r.ticker, q(r.group), q(r.basis), r.date, r.state ?? "", r.stateDays,
        ...ATTR_FIELDS.map((f) => x(r.values[f.key])),
        r.own?.n ?? "", x(r.own?.median), x(r.own?.hit), r.all?.n ?? "", x(r.all?.median), x(r.all?.hit),
        ...asOfCols.row(r.ticker, r.date),
      ].join(",")),
    ], `attribution-screen-${new Date().toISOString().slice(0, 10)}.csv`);
  };

  // ── Styling helpers
  const inputCls = "text-[11px] font-mono bg-background border border-border rounded px-2 py-1 text-foreground";
  const lblCls = "text-[9px] uppercase text-muted-foreground tracking-wider";
  const segBtn = (on: boolean) => `px-2.5 py-1 text-[11px] ${on ? "bg-primary/20 text-foreground" : "text-muted-foreground hover:bg-muted/40"}`;
  const measureLabel = ATTR_MEASURES.find((m) => m.key === measure)?.label ?? measure;
  const busy = loading || computing;

  return (
    <div className="h-full overflow-y-auto" data-testid="attr-screener-page">
      <div className="p-3 text-xs font-mono space-y-3">
        {/* Title */}
        <div className="flex items-start justify-between gap-2">
          <div>
            <h2 className="text-xs font-bold" data-testid="ascr-tab-title">Attribution <ValuationAsOfChip tickers={targets} className="ml-2 align-middle" testId="ascr-asof-chip" /></h2>
            <p className="text-[10px] text-muted-foreground max-w-4xl">
              Splits each stock's move over the window into the change in its multiple (re-rating) and the change in its
              estimate (revisions): Price move = Re-rating + Revisions, all in log %. <b>Screen</b> ranks the scope on that split today, and
              shows how unusual it is vs the name's own history and its peers. <b>Study</b> finds every past date a
              condition was met across the scope, and shows how those stocks traded afterwards.
            </p>
          </div>
          <PagePresets
            storageKey="reit-viz:attr-screener:presets"
            capture={configState}
            apply={hydrateConfig}
            testIdPrefix="ascr-presets"
            universe={() => targets}
            pin={universePin}
          />
          <AlertMeButton
            screenId="attribution-screener"
            route="/attribution-screener"
            presetKey="reit-viz:attr-screener:presets"
            defaultName={`Attribution · ${condLabel || "state entries"}`}
            getSpec={() => {
              if (!targets.length) return { error: "No names in scope." };
              // A plain basket scope follows the basket; any narrowing keeps today's names.
              const live = !universePin.exact && !!basketScope.basketId && !!basketScope.members && targets.length === basketScope.members.size;
              return {
                spec: {
                  targets, universe: live ? { kind: "basket", id: basketScope.basketId } : { kind: "list" },
                  groupField, basisMode, basisPeriod, windowDays, threshold, horizon, measure,
                  lookbackYears: LOOKBACKS.find((l) => l.key === lookback)?.years ?? null,
                  cond, enterDays: 5,
                },
                summary: `Every night: screen these ${targets.length} names and report the ones that ENTERED ${cond.states.length ? cond.states.map((s) => ATTR_STATE_LABELS[s]?.label ?? s).join(" / ") : "any state"}${cond.clauses.length ? " (matching the condition's clauses)" : ""} in the last 5 days.`,
              };
            }}
            getConfig={configState}
            testIdPrefix="ascr-alert"
          />
        </div>

        {/* Config */}
        <div className="flex flex-wrap items-end gap-3 border border-border rounded p-2 bg-card/40">
          <div className="flex flex-col">
            <label className={lblCls} title="Which estimate the multiple is built on. Auto = FFO, then EPRA, then EPS, per name.">Basis</label>
            <div className="flex gap-1 mt-0.5">
              <select value={basisMode} onChange={(e) => setBasisMode(e.target.value as BasisMode)} className={inputCls} data-testid="ascr-basis">
                <option value="auto">Auto</option>
                {basisFamilies.map((f) => <option key={f} value={f}>{f}</option>)}
              </select>
              <select value={basisPeriod} onChange={(e) => setBasisPeriod(e.target.value as BasisPeriod)} className={inputCls} data-testid="ascr-period">
                {PERIODS.map((p) => <option key={p} value={p}>{p}</option>)}
              </select>
              <label className="flex items-center gap-1 text-[10px] text-muted-foreground" title={ROLL_ADJUST_HELP}>
                <input type="checkbox" checked={rollAdj} onChange={(e) => setRollAdj(e.target.checked)} data-testid="ascr-roll-adjust" />
                FY roll adj
              </label>
            </div>
          </div>
          <div className="flex flex-col">
            <label className={lblCls} title="Trailing window the move is decomposed over">Window</label>
            <div className="flex rounded border border-border overflow-hidden mt-0.5">
              {WINDOWS.map((w) => (
                <button key={w.days} onClick={() => setWindowDays(w.days)} className={segBtn(windowDays === w.days)} data-testid={`ascr-window-${w.label}`}>{w.label}</button>
              ))}
            </div>
          </div>
          <div className="flex flex-col">
            <label className={lblCls} title="A driver 'dominates' the move (sets the state) when it is at least this share of |Re-rating| + |Revisions|">Dominance</label>
            <select value={threshold} onChange={(e) => setThreshold(parseFloat(e.target.value))} className={`${inputCls} mt-0.5`} data-testid="ascr-threshold">
              {[0.55, 0.6, 0.67, 0.75, 0.8].map((t) => <option key={t} value={t}>{Math.round(t * 100)}%</option>)}
            </select>
          </div>
          <div className="flex flex-col">
            <label className={lblCls} title="Forward horizon for the history columns and the study headline">Forward</label>
            <div className="flex rounded border border-border overflow-hidden mt-0.5">
              {HORIZONS.map((h) => (
                <button key={h.days} onClick={() => setHorizon(h.days)} className={segBtn(horizon === h.days)} data-testid={`ascr-horizon-${h.label}`}>{h.label}</button>
              ))}
            </div>
          </div>
          <div className="flex flex-col">
            <label className={lblCls} title="How forward returns are measured. REITs drift up over time, so absolute returns make most setups look bullish; vs Peers removes that.">Measure</label>
            <div className="flex rounded border border-border overflow-hidden mt-0.5">
              {ATTR_MEASURES.map((m) => (
                <button key={m.key} onClick={() => setMeasure(m.key)} className={segBtn(measure === m.key)} title={m.help} data-testid={`ascr-measure-${m.key}`}>{m.label}</button>
              ))}
            </div>
          </div>
          <div className="flex flex-col">
            <label className={lblCls} title="History used for forward-return stats (the %ile fields always use a trailing 5 years)">History</label>
            <div className="flex rounded border border-border overflow-hidden mt-0.5">
              {LOOKBACKS.map((l) => (
                <button key={l.key} onClick={() => setLookback(l.key)} className={segBtn(lookback === l.key)} data-testid={`ascr-lookback-${l.key}`}>{l.label}</button>
              ))}
            </div>
          </div>
          <div className="flex flex-col">
            <label className={lblCls} title="Peer group for 'vs peers' fields and the vs Peers measure">Peers</label>
            <select value={visibleClassKey(groupField)} onChange={(e) => setGroupField(e.target.value as GroupField)} className={`${inputCls} mt-0.5`} data-testid="ascr-group-field">
              {[...getClassTaxonomy().keys].reverse().map((k) => <option key={k} value={k}>{getClassTaxonomy().label(k)}</option>)}
            </select>
          </div>
          <div className="flex-1" />
          {loading ? (
            <button onClick={() => { cancelRef.current = true; }} className="text-[11px] font-bold px-4 py-1 rounded bg-rose-500/20 text-rose-300 border border-rose-500/40" data-testid="ascr-stop">
              Stop ({progress.done}/{progress.total})
            </button>
          ) : (
            <button onClick={handleLoad} disabled={targets.length === 0}
              className={`text-[11px] font-bold px-4 py-1 rounded disabled:opacity-50 ${dataReady ? "border border-border text-muted-foreground hover:bg-muted/40" : "bg-primary text-primary-foreground"}`}
              data-testid="ascr-load">
              {dataReady ? "Reload" : "Load"} · {targets.length} names
            </button>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2 text-[10px] text-muted-foreground" data-testid="ascr-status">
          {loadedInfo && (
            <span>
              Loaded <span className="text-foreground">{loadedInfo.n}</span> names through {loadedInfo.maxDate}
              {loadedInfo.basisMix ? ` · ${loadedInfo.basisMix}` : ""}
              {loadedInfo.skipped.length > 0 && <span title={loadedInfo.skipped.join(", ")}> · {loadedInfo.skipped.length} without estimate data</span>}
            </span>
          )}
          {!dataReady && loadedSig && <span className="text-amber-300">Scope or basis changed: Reload to update.</span>}
          {!loadedSig && screenRows.length > 0 && <span className="text-amber-300">Showing saved results: Load to recompute or run a study.</span>}
          {computing && <span className="text-sky-300">computing…</span>}
        </div>
        {error && <div className="text-[11px] text-rose-400" data-testid="ascr-error">{error}</div>}
        {universePin.state && (
          <UniversePinBanner pin={universePin} liveTickers={liveTargets} available={poolTickers} testIdPrefix="ascr-pin" />
        )}

        {/* Tabs */}
        <div className="flex rounded border border-border overflow-hidden w-fit">
          <button onClick={() => setTab("screen")} className={segBtn(tab === "screen")} data-testid="ascr-tab-screen">Screen</button>
          <button onClick={() => setTab("study")} className={segBtn(tab === "study")} data-testid="ascr-tab-study">Study: what happens after</button>
        </div>

        {tab === "screen" ? (
          <div className="space-y-2">
            {/* Quick screens */}
            <div className="flex flex-wrap items-center gap-1">
              <span className="text-[10px] text-muted-foreground mr-1">Quick screens:</span>
              <button onClick={() => setScreenPreset("")}
                className={`px-2 py-0.5 rounded border text-[10px] ${!screenPreset ? "border-primary bg-primary/20 text-foreground" : "border-border text-muted-foreground hover:bg-muted/40"}`}
                data-testid="ascr-qs-all">All ({liveRows.length})</button>
              {ATTR_PRESETS.map((p) => (
                <button key={p.key} onClick={() => setScreenPreset(screenPreset === p.key ? "" : p.key)}
                  className={`px-2 py-0.5 rounded border text-[10px] ${screenPreset === p.key ? "border-primary bg-primary/20 text-foreground" : "border-border text-muted-foreground hover:bg-muted/40"}`}
                  title={`${p.blurb}\n${describeCondition(p.cond)}`}
                  data-testid={`ascr-qs-${p.key}`}>
                  {p.label} ({presetCounts[p.key] ?? 0})
                </button>
              ))}
            </div>
            {presetObj && (
              <div className="flex flex-wrap items-center gap-2 text-[10px] border border-border rounded px-2 py-1 bg-card/30" data-testid="ascr-qs-detail">
                <span className="text-foreground font-bold">{presetObj.label}</span>
                <span className="text-muted-foreground">{presetObj.blurb}.</span>
                <span className="text-muted-foreground">Rule ({winLabel(windowDays)} window): {describeCondition(presetObj.cond)}</span>
                <button onClick={() => studyPreset(presetObj.key)} disabled={busy}
                  className="ml-auto px-2 py-0.5 rounded border border-sky-500/40 text-sky-300 bg-sky-500/10 hover:bg-sky-500/25 disabled:opacity-50"
                  title="Run this screen on every past date and see how the stocks traded afterwards"
                  data-testid="ascr-qs-study">
                  Study this setup →
                </button>
              </div>
            )}

            <div className="border border-border rounded">
              <div className="flex items-center bg-card/50 border-b border-border">
                <span className="flex-1 px-2 py-1 text-[11px] font-bold">
                  {cfRows.length} name{cfRows.length === 1 ? "" : "s"}
                  <span className="ml-2 text-[10px] font-normal text-muted-foreground">
                    {winLabel(windowDays)} window · history columns: {horLabel(horizon)} forward, {measureLabel}
                  </span>
                </span>
                {staleCount > 0 && (
                  <label className="flex items-center gap-1 text-[10px] text-muted-foreground mr-2"
                    title="Names whose data ends 30+ days before the freshest name; their values are as of that older date">
                    <input type="checkbox" checked={showStale} onChange={(e) => setShowStale(e.target.checked)} data-testid="ascr-show-stale" />
                    show {staleCount} stale
                  </label>
                )}
                <button onClick={exportScreen} disabled={!sortedRows.length}
                  className="mx-2 px-2 py-0.5 rounded text-[10px] border border-border text-muted-foreground hover:text-foreground hover:bg-card/80 disabled:opacity-40"
                  data-testid="ascr-export">CSV</button>
              </div>
              {screenRows.length === 0 ? (
                <div className="p-3 text-[11px] text-muted-foreground">
                  {loading ? `Loading ${progress.done}/${progress.total}…` : "Pick a scope and basis, then click Load."}
                </div>
              ) : (
                <div className="overflow-auto max-h-[70vh]" data-scroll-table="">
                  <ColumnFilterBar cf={cf} shown={cfRows.length} total={baseRows.length} className="px-2 py-1 border-b border-border" />
                  <table className="w-full text-[11px]" data-testid="ascr-table">
                    <thead className="sticky top-0 z-20 bg-card [&_th]:bg-card">
                      <tr className="text-[9px] text-muted-foreground">
                        <th colSpan={3} />
                        <th colSpan={5} className="border-l border-border/40 font-normal">Decomposition ({winLabel(windowDays)} window)</th>
                        <th colSpan={1} className="border-l border-border/40 font-normal">State</th>
                        <th colSpan={3} className="border-l border-border/40 font-normal">vs own 5Y history</th>
                        <th colSpan={2} className="border-l border-border/40 font-normal">vs peers</th>
                        <th colSpan={3} className="border-l border-border/40 font-normal" title="Past dates when this name was in today's state (sampled every 5 days)">This name in this state: next {horLabel(horizon)}</th>
                        <th colSpan={2} className="border-l border-border/40 font-normal" title="Past dates when any name in the scope was in this state">All names in this state: next {horLabel(horizon)}</th>
                        <th />
                      </tr>
                      <tr>
                        {(() => {
                          const h = horLabel(horizon);
                          const fld = (k: AttrField): [string, string, "left" | "right", Hint] => {
                            const f = ATTR_FIELDS.find((x) => x.key === k)!;
                            return [k, f.header, "right", { does: f.help }];
                          };
                          const cols: Array<[string, string, "left" | "right", Hint]> = [
                            ["ticker", SCREEN_HEAD.ticker, "left", { does: "Ticker or basket." }],
                            ["group", SCREEN_HEAD.group, "left", { does: "The peer group used for the vs-peers columns and the vs Peers measure." }],
                            ["basis", SCREEN_HEAD.basis, "left", { does: "Estimate basis used for this name (the multiple and estimate the split is built on)." }],
                            fld("tot"), fld("mult"), fld("est"), fld("multShare"),
                            ["split", SCREEN_HEAD.split, "left", { does: "Bar of the move split: blue = multiple (re-rating), amber = estimate (revisions).", read: "A dark shade = that part was negative." }],
                            ["state", SCREEN_HEAD.state, "left", { does: "Which driver set the move, at the dominance threshold: Rev rally / Compression / Re-rate rally / De-rate selloff / Rev selloff / Mixed.", read: "The small number is days in a row in this state. Hover a chip for the thesis." }],
                            fld("multPct"), fld("estPct"), fld("levelPct"), fld("multVsPeers"), fld("estVsPeers"),
                            ["ownMed", `${SCREEN_HEAD.ownMed} ${h}`, "right", { does: `Median ${h} forward return (${measureLabel}, log %) after past dates when this name was in today's state.`, read: "Dates are sampled every 5 days." }],
                            ["ownHit", `${SCREEN_HEAD.ownHit} ${h}`, "right", { does: `Share of those dates followed by a positive ${h} return (${measureLabel}).` }],
                            ["ownN", SCREEN_HEAD.ownN, "right", { does: "Past dates when this name was in today's state (sampled every 5 days).", read: "Needs 8+ before the median and % up are shown." }],
                            ["allMed", `${SCREEN_HEAD.allMed} ${h}`, "right", { does: `Median ${h} forward return (${measureLabel}, log %) pooled across every name in the scope that was in this state.` }],
                            ["allHit", `${SCREEN_HEAD.allHit} ${h}`, "right", { does: `Pooled share of positive ${h} forward returns (${measureLabel}) across every name in this state.` }],
                          ];
                          return cols.map(([key, label, align, hint]) => (
                            <th key={key} className={`px-1.5 py-1 font-mono align-bottom text-${align}`}>
                              {key === "split" ? <ColHead label={label} col={key} hint={hint} hintId="ascr-col-split" /> : (
                                <ColHead label={label} col={key} hint={hint} hintId={`ascr-col-${key}`} sort={sort} align={align}
                                  filter={<ColumnFilterButton cf={cf} columnKey={key} rows={baseRows} />} />
                              )}
                            </th>
                          ));
                        })()}
                        <th className="px-1.5 py-1" />
                      </tr>
                    </thead>
                    <tbody>
                      {sortedRows.length === 0 && (
                        <tr><td colSpan={21} className="px-2 py-2 text-muted-foreground">No names match{presetObj ? ` "${presetObj.label}"` : ""} with the current filters.</td></tr>
                      )}
                      {sortedRows.map((r) => {
                        const x = r.values;
                        return (
                          <tr key={r.ticker} className="border-t border-border hover:bg-card/40" data-testid={`ascr-row-${r.ticker}`}>
                            <td className="px-1.5 py-1 font-bold whitespace-nowrap">
                              {r.ticker}
                              <OpenInChartsButton ticker={r.ticker} source="Valuation Screener · Attribution" testId={`ascr-open-charts-${r.ticker}`} className="ml-1.5" />
                              <ValuationRowMark ticker={r.ticker} />
                              {staleCutoff && r.date < staleCutoff && (
                                <span className="ml-1 px-1 rounded text-[9px] font-normal bg-amber-500/20 text-amber-300 border border-amber-500/40"
                                  title={`Data ends ${r.date}; this row is as of that date`}>to {r.date}</span>
                              )}
                            </td>
                            <td className="px-1.5 py-1 text-muted-foreground truncate max-w-[140px]" title={r.group}>{r.group}</td>
                            <td className="px-1.5 py-1 text-muted-foreground whitespace-nowrap">{r.basis}</td>
                            <td className={`px-1.5 py-1 text-right ${sgnCls(x.tot)}`}>{fmtP(x.tot)}</td>
                            <td className={`px-1.5 py-1 text-right ${sgnCls(x.mult)}`}>{fmtP(x.mult)}</td>
                            <td className={`px-1.5 py-1 text-right ${sgnCls(x.est)}`}>{fmtP(x.est)}</td>
                            <td className="px-1.5 py-1 text-right text-muted-foreground">{fmtN(x.multShare)}%</td>
                            <td className="px-1.5 py-1"><SplitBar mult={x.mult} est={x.est} /></td>
                            <td className="px-1.5 py-1 whitespace-nowrap">
                              <StateChip state={r.state} />
                              {r.state && <span className="ml-1 text-[9px] text-muted-foreground" title="Consecutive days in this state">{r.stateDays}d</span>}
                            </td>
                            <td className={`px-1.5 py-1 text-right ${pctileCls(x.multPct)}`}>{fmtN(x.multPct)}</td>
                            <td className={`px-1.5 py-1 text-right ${pctileCls(x.estPct)}`}>{fmtN(x.estPct)}</td>
                            <td className="px-1.5 py-1 text-right">{fmtN(x.levelPct)}</td>
                            <td className={`px-1.5 py-1 text-right ${sgnCls(x.multVsPeers)}`}>{fmtP(x.multVsPeers)}</td>
                            <td className={`px-1.5 py-1 text-right ${sgnCls(x.estVsPeers)}`}>{fmtP(x.estVsPeers)}</td>
                            <td className={`px-1.5 py-1 text-right border-l border-border/30 ${sgnCls(r.own?.median)}`}>{fmtP(r.own?.median)}</td>
                            <td className="px-1.5 py-1 text-right">{r.own ? `${r.own.hit.toFixed(0)}%` : "—"}</td>
                            <td className="px-1.5 py-1 text-right text-muted-foreground">{r.own?.n ?? "—"}</td>
                            <td className={`px-1.5 py-1 text-right border-l border-border/30 ${sgnCls(r.all?.median)}`}>{fmtP(r.all?.median)}</td>
                            <td className="px-1.5 py-1 text-right">{r.all ? `${r.all.hit.toFixed(0)}%` : "—"}</td>
                            <td className="px-1.5 py-1 whitespace-nowrap">
                              <button onClick={() => openInAttribution(r.ticker)}
                                className="text-[10px] px-1.5 py-0.5 rounded border border-sky-500/40 text-sky-300 bg-sky-500/10 hover:bg-sky-500/25 mr-1"
                                title="Open this name on the Attribution page (charts, rolling split, single-name backtest)"
                                data-testid={`ascr-attr-${r.ticker}`}>Attr →</button>
                              <button onClick={() => navigateToTicker(r.ticker)}
                                className="text-[10px] px-1.5 py-0.5 rounded border border-border text-muted-foreground hover:text-foreground hover:bg-muted/40"
                                data-testid={`ascr-chart-${r.ticker}`}>Chart →</button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
            <details className="text-[10px] text-muted-foreground">
              <summary className="cursor-pointer">How to read this</summary>
              <div className="mt-1 space-y-1 max-w-4xl">
                <p><b>Re-rating / Revisions</b> split the window's move: a stock up 10% with Re-rating +12% and Revisions −2% rallied on re-rating while estimates were cut. All moves are log %, so Re-rating + Revisions = Price move (to within rounding in the stored multiples).</p>
                <p><b>vs own 5Y history</b> ranks today's window against every same-length window in the name's trailing 5 years (0–100). Re-rating vs own 5Y = 3 means only 3% of its past 3-month windows de-rated more. <b>Multiple richness</b> is the multiple itself (0 = cheapest in 5 years).</p>
                <p><b>vs peers</b> subtracts the median of the other names in the same group on the same day, so Revisions vs peers of +4 means revisions 4 points better than the group.</p>
                <p><b>History columns</b> look back at dates when the name (or any name) was in the same state, and report what the stock did over the next {horLabel(horizon)}, measured {measureLabel.toLowerCase()}. They're a quick read; use <b>Study this setup</b> for the full event study with baselines.</p>
              </div>
            </details>
          </div>
        ) : (
          <StudyPanel
            cond={cond} setCond={setCond} condLabel={condLabel} setCondLabel={setCondLabel}
            cooldown={cooldown} setCooldown={setCooldown} edgeOnly={edgeOnly} setEdgeOnly={setEdgeOnly}
            runStudy={() => runStudy()} busy={busy} loading={loading} progress={progress}
            study={study} studyParams={studyParams} studyLabel={studyLabel}
            measure={measure} horizon={horizon}
            breakdownTab={breakdownTab} setBreakdownTab={setBreakdownTab}
            eventTicker={eventTicker} setEventTicker={setEventTicker}
            onChart={showTriggersOnChart} onAttr={openInAttribution}
            inputCls={inputCls} lblCls={lblCls}
          />
        )}
      </div>
    </div>
  );
}

// ─── Study panel ─────────────────────────────────────────────────────────────

interface StudyPanelProps {
  cond: AttrCondition;
  setCond: (c: AttrCondition) => void;
  condLabel: string;
  setCondLabel: (s: string) => void;
  cooldown: number;
  setCooldown: (n: number) => void;
  edgeOnly: boolean;
  setEdgeOnly: (b: boolean) => void;
  runStudy: () => void;
  busy: boolean;
  loading: boolean;
  progress: { done: number; total: number };
  study: StudyResult | null;
  studyParams: StudyParams | null;
  studyLabel: string;
  measure: AttrMeasure;
  horizon: number;
  breakdownTab: "group" | "ticker" | "year";
  setBreakdownTab: (t: "group" | "ticker" | "year") => void;
  eventTicker: string;
  setEventTicker: (t: string) => void;
  onChart: (ticker: string) => void;
  onAttr: (ticker: string) => void;
  inputCls: string;
  lblCls: string;
}

function verdictOf(s: FwdStats | null, base: FwdStats | null): { label: string; cls: string; help: string } {
  if (!s || s.n < 20) return { label: "Too few events", cls: "text-muted-foreground border-border", help: "Fewer than 20 events at this horizon" };
  const t = s.tClust;
  const edge = s.mean - (base?.mean ?? 0);
  if (t != null && Math.abs(t) >= 2) {
    return edge > 0
      ? { label: "Bullish edge", cls: "text-emerald-300 border-emerald-500/50 bg-emerald-500/10", help: "Event mean beats the baseline with a month-clustered |t| ≥ 2" }
      : { label: "Bearish edge", cls: "text-rose-300 border-rose-500/50 bg-rose-500/10", help: "Event mean trails the baseline with a month-clustered |t| ≥ 2" };
  }
  if (t != null && Math.abs(t) >= 1.5) {
    return { label: edge > 0 ? "Weak bullish" : "Weak bearish", cls: "text-amber-300 border-amber-500/50 bg-amber-500/10", help: "Month-clustered |t| between 1.5 and 2: suggestive, not reliable" };
  }
  return { label: "No reliable edge", cls: "text-muted-foreground border-border bg-muted/20", help: "Month-clustered |t| < 1.5 vs the baseline" };
}

function StudyPanel(props: StudyPanelProps) {
  const {
    cond, setCond, condLabel, setCondLabel, cooldown, setCooldown, edgeOnly, setEdgeOnly, runStudy, busy, loading, progress,
    study, studyParams, studyLabel, measure, horizon, breakdownTab, setBreakdownTab, eventTicker, setEventTicker,
    onChart, onAttr, inputCls, lblCls,
  } = props;
  const [showAllEvents, setShowAllEvents] = useState(false);
  const [showBand, setShowBand] = useState(false);
  const ct = useChartTheme();
  const line = (c: string) => guardLine(c, ct.theme);

  const setClause = (i: number, patch: Partial<AttrClause>) => {
    setCond({ ...cond, clauses: cond.clauses.map((c, k) => (k === i ? { ...c, ...patch } : c)) });
    setCondLabel("Custom");
  };
  const toggleState = (s: AttrState) => {
    setCond({ ...cond, states: cond.states.includes(s) ? cond.states.filter((x) => x !== s) : [...cond.states, s] });
    setCondLabel("Custom");
  };

  const hIdx = study ? Math.max(0, study.horizons.indexOf(horizon)) : 0;
  const hDays = study?.horizons[hIdx] ?? horizon;
  const mLabel = ATTR_MEASURES.find((m) => m.key === measure)?.label ?? measure;
  const s = study?.stats[measure]?.[hIdx] ?? null;
  const b = study?.baseline[measure]?.[hIdx] ?? null;
  const verdict = study ? verdictOf(s, b) : null;
  const path = study?.path[measure] ?? [];
  const pathData = path.map((p) => ({ ...p, band: [p.p25, p.p75] as [number, number] }));
  const hist = useMemo(() => buildHistogram(study?.dist[measure]?.[hIdx] ?? []), [study, measure, hIdx]);

  const breakdownRows: BreakdownRow[] = study
    ? (breakdownTab === "group" ? study.byGroup : breakdownTab === "ticker" ? study.byTicker : study.byYear)
    : [];
  const bdSort = useTableSort<BreakdownRow>(breakdownTab === "year" ? "key" : "n", breakdownTab === "year" ? "desc" : "desc", "desc", "attr-screener-bd");
  const bdSorted = bdSort.apply(breakdownRows, (r, key) => {
    if (key === "key") return r.key;
    if (key === "n") return r.n;
    if (key === "lastDate") return r.lastDate;
    const st = r.stats[measure]?.[hIdx];
    return st ? (st as any)[key] : null;
  });

  const events = study ? (eventTicker ? study.events.filter((e) => e.ticker === eventTicker) : study.events) : [];
  const shownEvents = showAllEvents ? events : events.slice(0, 200);

  const exportEvents = () => {
    if (!study) return;
    const hs = study.horizons;
    const head = ["date", "symbol", "group", "state", "tot", "mult", "est",
      ...ATTR_MEASURES.flatMap((m) => hs.map((h) => `${m.key}_${h}d`))];
    const x = (n: number | null | undefined) => (n == null || !Number.isFinite(n) ? "" : n.toFixed(3));
    downloadCsv([
      `# attribution study | ${studyLabel} | ${studyParams ? describeCondition(studyParams.cond) : ""} | window ${studyParams ? winLabel(studyParams.window) : ""} | cooldown ${studyParams?.cooldown} | edge-only ${studyParams?.edgeOnly}`,
      head.join(","),
      ...events.map((e) => [e.date, e.ticker, `"${e.group}"`, e.state ?? "", x(e.tot), x(e.mult), x(e.est),
        ...ATTR_MEASURES.flatMap((m) => hs.map((_, hi) => x(e.fwd[m.key][hi])))].join(",")),
    ], `attribution-study-${new Date().toISOString().slice(0, 10)}.csv`);
  };

  const tip = { background: "hsl(var(--card))", border: "1px solid hsl(var(--border))", fontSize: 11 };
  const axisTick = { fontSize: 10, fill: "hsl(var(--muted-foreground))" };

  return (
    <div className="space-y-3" data-testid="ascr-study">
      {/* Condition builder */}
      <div className="border border-border rounded p-2 bg-card/40 space-y-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className={lblCls}>Condition</span>
          <select value="" onChange={(e) => {
            const p = ATTR_PRESETS.find((x) => x.key === e.target.value);
            if (p) { setCond(p.cond); setCondLabel(p.label); }
          }} className={inputCls} data-testid="ascr-study-preset">
            <option value="">Start from a preset…</option>
            {ATTR_PRESETS.map((p) => <option key={p.key} value={p.key}>{p.label}</option>)}
          </select>
          <span className="text-[10px] text-muted-foreground">{condLabel}</span>
        </div>
        {cond.clauses.map((c, i) => (
          <div key={i} className="flex items-center gap-1" data-testid={`ascr-clause-${i}`}>
            <select value={c.field} onChange={(e) => setClause(i, { field: e.target.value as AttrField })} className={inputCls}
              title={ATTR_FIELDS.find((f) => f.key === c.field)?.help} data-testid={`ascr-clause-field-${i}`}>
              {ATTR_FIELDS.map((f) => <option key={f.key} value={f.key}>{f.label}{f.unit === "%" ? " (%)" : f.unit === "share" ? " (0–100)" : " (0–100 %ile)"}</option>)}
            </select>
            <select value={c.op} onChange={(e) => setClause(i, { op: e.target.value as "gte" | "lte" })} className={inputCls} data-testid={`ascr-clause-op-${i}`}>
              <option value="gte">≥</option>
              <option value="lte">≤</option>
            </select>
            <input type="number" step="any" defaultValue={c.value} key={`${i}-${c.field}-${c.value}`}
              onBlur={(e) => { const val = parseFloat(e.target.value); if (Number.isFinite(val)) setClause(i, { value: val }); }}
              onKeyDown={(e) => { if (e.key === "Enter") (e.target as HTMLInputElement).blur(); }}
              className={`${inputCls} w-20`} data-testid={`ascr-clause-value-${i}`} />
            <button onClick={() => { setCond({ ...cond, clauses: cond.clauses.filter((_, k) => k !== i) }); setCondLabel("Custom"); }}
              className="px-1.5 text-muted-foreground hover:text-rose-300" title="Remove" data-testid={`ascr-clause-remove-${i}`}>×</button>
          </div>
        ))}
        <div className="flex flex-wrap items-center gap-1">
          <button onClick={() => { setCond({ ...cond, clauses: [...cond.clauses, { field: "mult", op: "lte", value: -5 }] }); setCondLabel("Custom"); }}
            className="px-2 py-0.5 rounded border border-border text-[10px] text-muted-foreground hover:bg-muted/40" data-testid="ascr-clause-add">+ Add condition</button>
          <span className="text-[10px] text-muted-foreground ml-2">State:</span>
          {ATTR_STATES.map((st) => (
            <button key={st} onClick={() => toggleState(st)}
              className={`px-1.5 py-0.5 rounded border text-[10px] ${cond.states.includes(st) ? STATE_CLS[st] : "border-border text-muted-foreground hover:bg-muted/40"}`}
              title={ATTR_STATE_LABELS[st].thesis} data-testid={`ascr-state-${st}`}>
              {STATE_SHORT[st]}
            </button>
          ))}
          <span className="text-[10px] text-muted-foreground">{cond.states.length ? "(any of these)" : "(any state)"}</span>
        </div>
        <div className="flex flex-wrap items-end gap-3">
          <div className="flex flex-col">
            <label className={lblCls} title="After a trigger, the same name can't trigger again for this many trading days">Cooldown (days)</label>
            <input type="number" min={1} max={504} value={cooldown}
              onChange={(e) => { const n = parseInt(e.target.value, 10); if (Number.isFinite(n) && n >= 1) setCooldown(n); }}
              className={`${inputCls} w-20 mt-0.5`} data-testid="ascr-cooldown" />
          </div>
          <label className="flex items-center gap-1 text-[10px] text-muted-foreground pb-1"
            title="Count a trigger only on the day the condition turns true, not on every day it stays true">
            <input type="checkbox" checked={edgeOnly} onChange={(e) => setEdgeOnly(e.target.checked)} data-testid="ascr-edge-only" />
            First day only
          </label>
          <div className="flex-1" />
          <button onClick={runStudy} disabled={busy}
            className="text-[11px] font-bold px-4 py-1 rounded bg-primary text-primary-foreground disabled:opacity-50" data-testid="ascr-study-run">
            {loading ? `Loading ${progress.done}/${progress.total}…` : busy ? "Running…" : "Run study"}
          </button>
        </div>
        <div className="text-[10px] text-muted-foreground">Rule: {describeCondition(cond)}</div>
      </div>

      {!study ? (
        <div className="text-[11px] text-muted-foreground p-2">
          Pick a condition (or a preset) and click Run study. Every name in the scope is checked on every past date; each time
          the condition is met counts as an event, and the page shows what the stock did over the following days.
        </div>
      ) : (
        <>
          {/* Headline */}
          <div className="border border-border rounded p-2 bg-card/30 space-y-1" data-testid="ascr-study-headline">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-bold text-[12px]">{studyLabel}</span>
              {verdict && <span className={`px-2 py-0.5 rounded border text-[10px] font-bold ${verdict.cls}`} title={verdict.help} data-testid="ascr-verdict">{verdict.label}</span>}
              <span className="text-[10px] text-muted-foreground">
                {studyParams ? `${describeCondition(studyParams.cond)} · ${winLabel(studyParams.window)} window · cooldown ${studyParams.cooldown}d${studyParams.edgeOnly ? " · first day only" : ""}` : ""}
              </span>
            </div>
            {study.nEvents === 0 ? (
              <div className="text-[11px] text-muted-foreground">No events: the condition never triggered in this scope and history.</div>
            ) : (
              <div className="text-[11px]">
                <b>{study.nEvents.toLocaleString()}</b> events in <b>{study.nTickers}</b> names, {study.firstDate} → {study.lastDate}.
                {s && (
                  <> Over the next <b>{horLabel(hDays)}</b>, the average event returned <b className={sgnCls(s.mean)}>{fmtP(s.mean, 2)}</b> {mLabel.toLowerCase()} (median <span className={sgnCls(s.median)}>{fmtP(s.median, 2)}</span>), and <b>{s.hit.toFixed(0)}%</b> were positive.
                    {b && <> On a typical day the same measure averaged <span className={sgnCls(b.mean)}>{fmtP(b.mean, 2)}</span> with {b.hit.toFixed(0)}% positive, so the edge is <b className={sgnCls(s.mean - b.mean)}>{fmtP(s.mean - b.mean, 2)}</b>.</>}
                  </>
                )}
              </div>
            )}
          </div>

          {study.nEvents > 0 && (
            <>
              {/* Stats by horizon */}
              <div className="border border-border rounded overflow-x-auto">
                <table className="w-full text-[11px]" data-testid="ascr-study-stats">
                  <thead className="bg-card/40">
                    <tr className="text-muted-foreground">
                      {([
                        ["horizon", "Horizon", "left", { does: "Forward window after the trigger, in trading days." }, ""],
                        ["n", "# events", "right", GH.sampleSize("trigger events with a full forward window"), ""],
                        ["mean", "Avg fwd return", "right", { does: `Average forward return after the events (${mLabel}, log %).` }, ""],
                        ["median", "Median fwd return", "right", { does: `Median forward return after the events (${mLabel}, log %).` }, ""],
                        ["p25p75", "Middle half (p25 / p75)", "right", { does: "25th and 75th percentile forward returns: the middle half of events falls between them." }, ""],
                        ["hit", G.pctUp(), "right", { does: `Share of events with a forward return above 0 (${mLabel}).` }, ""],
                        ["bmean", "All-days avg", "right", { does: `Average forward return (${mLabel}) from every 10th day of every name in the history window, with no condition: the benchmark.` }, "border-l border-border/40"],
                        ["bhit", `All-days ${G.pctUp()}`, "right", { does: "Share of those benchmark days with a forward return above 0." }, ""],
                        ["edge", G.vsBaseline("all days"), "right", { ...GH.vsNormal("all days"), does: "Event average minus the all-days average." }, "border-l border-border/40"],
                        ["tclust", `${G.tStat} (by month)`, "right", { ...GH.tStat("events grouped by calendar month"), does: "t‑statistic of the vs-all-days edge with events grouped by calendar month (events on the same days aren't independent).", read: "|t| ≥ 2 is the bar." }, ""],
                      ] as Array<[string, string, "left" | "right", Hint, string]>).map(([key, label, align, hint, cls]) => (
                        <th key={key} className={`px-2 py-1 align-bottom text-${align} ${cls}`}>
                          <ColHead label={label} col={key} hint={hint} hintId={`ascr-study-col-${key}`} align={align} />
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {study.horizons.map((h, hi) => {
                      const st = study.stats[measure][hi], bs = study.baseline[measure][hi];
                      return (
                        <tr key={h} className={`border-t border-border ${h === hDays ? "bg-primary/5" : ""}`}>
                          <td className="px-2 py-1">{horLabel(h)} ({h}d)</td>
                          <td className="px-2 py-1 text-right">{st?.n ?? "—"}</td>
                          <td className={`px-2 py-1 text-right ${sgnCls(st?.mean)}`}>{fmtP(st?.mean, 2)}</td>
                          <td className={`px-2 py-1 text-right ${sgnCls(st?.median)}`}>{fmtP(st?.median, 2)}</td>
                          <td className="px-2 py-1 text-right text-muted-foreground">{st ? `${fmtP(st.p25)} / ${fmtP(st.p75)}` : "—"}</td>
                          <td className="px-2 py-1 text-right">{st ? `${st.hit.toFixed(0)}%` : "—"}</td>
                          <td className={`px-2 py-1 text-right border-l border-border/30 ${sgnCls(bs?.mean)}`}>{fmtP(bs?.mean, 2)}</td>
                          <td className="px-2 py-1 text-right">{bs ? `${bs.hit.toFixed(0)}%` : "—"}</td>
                          <td className={`px-2 py-1 text-right border-l border-border/30 font-bold ${sgnCls(st && bs ? st.mean - bs.mean : null)}`}>{st && bs ? fmtP(st.mean - bs.mean, 2) : "—"}</td>
                          <td className={`px-2 py-1 text-right ${st?.tClust != null && Math.abs(st.tClust) >= 2 ? "font-bold text-foreground" : "text-muted-foreground"}`}>{fmtN(st?.tClust, 2)}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              {/* Charts */}
              <div className="grid grid-cols-1 xl:grid-cols-3 gap-3">
                <div className="border border-border rounded p-2 xl:col-span-2" data-testid="ascr-study-path">
                  <div className="flex items-center text-[10px] text-muted-foreground mb-1">
                    <span className="flex-1">
                      Average path after the trigger ({mLabel}, log %). Solid = mean, dashed = median, dotted = a typical day{showBand ? ", shaded = middle 50% of events" : ""}.
                    </span>
                    <label className="flex items-center gap-1" title="Show the 25th–75th percentile range of events (much wider than the averages)">
                      <input type="checkbox" checked={showBand} onChange={(e) => setShowBand(e.target.checked)} data-testid="ascr-path-band" /> spread
                    </label>
                  </div>
                  <div className="h-64">
                    <ResponsiveContainer width="100%" height="100%">
                      <ComposedChart data={pathData} margin={{ top: 6, right: 12, bottom: 14, left: 0 }}>
                        <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" />
                        <XAxis dataKey="k" type="number" domain={[0, "dataMax"]} tick={axisTick}
                          label={{ value: "Trading days after trigger", position: "insideBottom", offset: -6, style: { fontSize: 10, fill: "hsl(var(--muted-foreground))" } }} />
                        <YAxis tick={axisTick} tickFormatter={(x) => `${Number(x).toFixed(1)}%`} width={48} />
                        <Tooltip contentStyle={tip}
                          labelFormatter={(k) => `Day ${k}`}
                          formatter={(val: any, name: any) => {
                            if (name === "band" && Array.isArray(val)) return [`${val[0].toFixed(2)}% to ${val[1].toFixed(2)}%`, "25th–75th"];
                            const labels: Record<string, string> = { mean: "Event mean", median: "Event median", base: "Typical day", n: "Events" };
                            return [name === "n" ? val : `${Number(val).toFixed(2)}%`, labels[name] ?? name];
                          }} />
                        <ReferenceLine y={0} stroke="hsl(var(--muted-foreground))" strokeDasharray="3 3" />
                        {study.horizons.map((h) => <ReferenceLine key={h} x={h} stroke="hsl(var(--border))" />)}
                        {showBand && <Area dataKey="band" stroke="none" fill="#38bdf8" fillOpacity={0.12} isAnimationActive={false} />}
                        <Line dataKey="mean" stroke={line("#38bdf8")} strokeWidth={2} dot={false} isAnimationActive={false} />
                        <Line dataKey="median" stroke={line("#38bdf8")} strokeWidth={1} strokeDasharray="4 3" dot={false} isAnimationActive={false} />
                        <Line dataKey="base" stroke={line("#a1a1aa")} strokeWidth={1.5} strokeDasharray="1 3" dot={false} isAnimationActive={false} />
                      </ComposedChart>
                    </ResponsiveContainer>
                  </div>
                </div>
                <div className="border border-border rounded p-2" data-testid="ascr-study-hist">
                  <div className="text-[10px] text-muted-foreground mb-1">{horLabel(hDays)} forward return distribution ({mLabel})</div>
                  <div className="h-64">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={hist} margin={{ top: 6, right: 6, bottom: 14, left: 0 }}>
                        <XAxis dataKey="mid" type="number" domain={["dataMin", "dataMax"]} tick={axisTick} tickFormatter={(x) => `${Number(x).toFixed(0)}%`} />
                        <YAxis tick={axisTick} width={32} />
                        <Tooltip contentStyle={tip} formatter={(val: any) => [val, "Events"]}
                          labelFormatter={(_l: any, payload: any) => {
                            const it = payload?.[0]?.payload;
                            return it ? `${it.lo.toFixed(1)}% to ${it.hi.toFixed(1)}%` : "";
                          }} />
                        <ReferenceLine x={0} stroke="hsl(var(--muted-foreground))" />
                        {s && <ReferenceLine x={s.median} stroke={line("#38bdf8")} strokeDasharray="4 3" />}
                        <Bar dataKey="count" fill="#38bdf8" fillOpacity={0.7} isAnimationActive={false} />
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                </div>
              </div>
            </>
          )}

          {/* Firing now */}
          <div className="border border-border rounded p-2" data-testid="ascr-firing">
            <div className="text-[10px] text-muted-foreground mb-1">
              Meeting the condition today ({study.firingNow.length}): click to put this name's past triggers on its chart
            </div>
            {study.firingNow.length === 0 ? (
              <div className="text-[11px] text-muted-foreground">None.</div>
            ) : (
              <div className="flex flex-wrap gap-1">
                {study.firingNow.map((f) => (
                  <button key={f.ticker} onClick={() => onChart(f.ticker)}
                    className={`px-2 py-0.5 rounded border text-[10px] hover:bg-muted/40 ${f.stale ? "border-amber-500/40 text-amber-300" : "border-border"}`}
                    title={`${f.group} · ${f.days} day(s) in a row · Price move ${fmtP(f.tot)}, Re-rating ${fmtP(f.mult)}, Revisions ${fmtP(f.est)} (log %)${f.stale ? ` · data ends ${f.date}` : ""}`}
                    data-testid={`ascr-firing-${f.ticker}`}>
                    <b>{f.ticker}</b> <span className="text-muted-foreground">{f.days}d</span>
                  </button>
                ))}
              </div>
            )}
          </div>

          {study.nEvents > 0 && (
            <div className="grid grid-cols-1 xl:grid-cols-2 gap-3">
              {/* Breakdown */}
              <div className="border border-border rounded">
                <div className="flex items-center gap-2 bg-card/50 border-b border-border px-2 py-1">
                  <span className="text-[11px] font-bold flex-1">Breakdown ({horLabel(hDays)}, {mLabel})</span>
                  <div className="flex rounded border border-border overflow-hidden">
                    {(["group", "ticker", "year"] as const).map((k) => (
                      <button key={k} onClick={() => setBreakdownTab(k)}
                        className={`px-2 py-0.5 text-[10px] ${breakdownTab === k ? "bg-primary/20 text-foreground" : "text-muted-foreground hover:bg-muted/40"}`}
                        data-testid={`ascr-bd-${k}`}>{k === "group" ? "By group" : k === "ticker" ? "By name" : "By year"}</button>
                    ))}
                  </div>
                </div>
                <div className="max-h-[420px] overflow-y-auto">
                  <table className="w-full text-[11px]" data-testid="ascr-bd-table">
                    <thead className="bg-card sticky top-0 z-20 [&_th]:bg-card">
                      <tr>
                        {([
                          ["key", breakdownTab === "group" ? "Group" : breakdownTab === "ticker" ? "Name" : "Year", "left", { does: breakdownTab === "group" ? "Peer group of the triggering names." : breakdownTab === "ticker" ? "Triggering name. Click to filter the event list to it." : "Calendar year of the trigger." }],
                          ["n", "Events", "right", GH.sampleSize("trigger events in this bucket")],
                          ["mean", "Avg fwd return", "right", { does: `Average ${horLabel(hDays)} forward return (${mLabel}, log %) after this bucket's events.` }],
                          ["median", "Median fwd return", "right", { does: `Median ${horLabel(hDays)} forward return (${mLabel}, log %) after this bucket's events.` }],
                          ["hit", G.pctUp(), "right", { does: `Share of this bucket's events with a positive ${horLabel(hDays)} forward return (${mLabel}).` }],
                          ["lastDate", "Last event", "right", { does: "Date of the bucket's most recent trigger." }],
                        ] as Array<[string, string, "left" | "right", Hint]>)
                          .map(([key, label, align, hint]) => (
                            <th key={key} className={`px-2 py-1 align-bottom text-${align}`}><SortHeader label={label} columnKey={key} sort={bdSort} align={align} hint={hint} hintId={`ascr-bd-col-${key}`} /></th>
                          ))}
                        {breakdownTab === "ticker" && <th />}
                      </tr>
                    </thead>
                    <tbody>
                      {bdSorted.map((r) => {
                        const st = r.stats[measure]?.[hIdx];
                        return (
                          <tr key={r.key} className="border-t border-border hover:bg-card/40" data-testid={`ascr-bd-row-${r.key}`}>
                            <td className="px-2 py-1 truncate max-w-[180px] whitespace-nowrap" title={r.key}>
                              {breakdownTab === "ticker" ? (
                                <>
                                  <button className={`font-bold hover:underline ${eventTicker === r.key ? "text-sky-300" : ""}`}
                                    onClick={() => setEventTicker(eventTicker === r.key ? "" : r.key)} title="Filter the event list to this name">{r.key}</button>
                                  <OpenInChartsButton ticker={r.key} source="Valuation Screener · Attribution" testId={`ascr-bd-open-charts-${r.key}`} className="ml-1.5" />
                                </>
                              ) : r.key}
                            </td>
                            <td className="px-2 py-1 text-right">{r.n}</td>
                            <td className={`px-2 py-1 text-right ${sgnCls(st?.mean)}`}>{fmtP(st?.mean)}</td>
                            <td className={`px-2 py-1 text-right ${sgnCls(st?.median)}`}>{fmtP(st?.median)}</td>
                            <td className="px-2 py-1 text-right">{st ? `${st.hit.toFixed(0)}%` : "—"}</td>
                            <td className="px-2 py-1 text-right text-muted-foreground">{r.lastDate}</td>
                            {breakdownTab === "ticker" && (
                              <td className="px-2 py-1 whitespace-nowrap">
                                <button onClick={() => onChart(r.key)} className="text-[10px] px-1.5 py-0.5 rounded border border-border text-muted-foreground hover:text-foreground"
                                  title="Open Charts with every trigger marked" data-testid={`ascr-bd-chart-${r.key}`}>Chart ▸</button>
                              </td>
                            )}
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* Events */}
              <div className="border border-border rounded">
                <div className="flex items-center gap-2 bg-card/50 border-b border-border px-2 py-1">
                  <span className="text-[11px] font-bold flex-1">
                    Events {eventTicker ? `for ${eventTicker}` : ""} ({events.length.toLocaleString()}{study.events.length < study.nEvents && !eventTicker ? ` most recent of ${study.nEvents.toLocaleString()}` : ""})
                  </span>
                  {eventTicker && <button onClick={() => setEventTicker("")} className="text-[10px] text-muted-foreground hover:text-foreground">clear</button>}
                  {events.length > 200 && (
                    <label className="flex items-center gap-1 text-[10px] text-muted-foreground">
                      <input type="checkbox" checked={showAllEvents} onChange={(e) => setShowAllEvents(e.target.checked)} /> all
                    </label>
                  )}
                  <button onClick={exportEvents} className="px-2 py-0.5 rounded text-[10px] border border-border text-muted-foreground hover:text-foreground" data-testid="ascr-events-export">CSV</button>
                </div>
                <div className="max-h-[420px] overflow-y-auto">
                  <table className="w-full text-[11px]" data-testid="ascr-events-table">
                    <thead className="bg-card sticky top-0 z-20 [&_th]:bg-card">
                      <tr className="text-muted-foreground">
                        <th className="px-2 py-1 text-left">Date</th>
                        <th className="px-2 py-1 text-left">Name</th>
                        {(["tot", "mult", "est"] as AttrField[]).map((k) => {
                          const f = ATTR_FIELDS.find((x) => x.key === k)!;
                          return (
                            <th key={k} className="px-2 py-1 text-right align-bottom">
                              <ColHead label={f.header} col={k} align="right" hintId={`ascr-ev-col-${k}`}
                                hint={{ does: `${f.help}`, read: `Over the ${studyParams ? winLabel(studyParams.window) : ""} window ending on the trigger date.` }} />
                            </th>
                          );
                        })}
                        {study.horizons.map((h) => (
                          <th key={h} className="px-2 py-1 text-right align-bottom">
                            <ColHead label={`Fwd ${horLabel(h)}`} col={`fwd${h}`} align="right" hintId={`ascr-ev-col-fwd${h}`}
                              hint={{ does: `Forward return over the ${h} trading days after the trigger (${mLabel}, log %).` }} />
                          </th>
                        ))}
                        <th />
                      </tr>
                    </thead>
                    <tbody>
                      {shownEvents.map((e, i) => (
                        <tr key={`${e.ticker}-${e.date}-${i}`} className="border-t border-border hover:bg-card/40">
                          <td className="px-2 py-1 whitespace-nowrap">{e.date}</td>
                          <td className="px-2 py-1 font-bold whitespace-nowrap" title={e.group}>
                            {e.ticker}
                            <OpenInChartsButton ticker={e.ticker} source="Valuation Screener · Attribution" testId={`ascr-ev-open-charts-${e.ticker}`} className="ml-1.5" />
                          </td>
                          <td className={`px-2 py-1 text-right ${sgnCls(e.tot)}`}>{fmtP(e.tot)}</td>
                          <td className={`px-2 py-1 text-right ${sgnCls(e.mult)}`}>{fmtP(e.mult)}</td>
                          <td className={`px-2 py-1 text-right ${sgnCls(e.est)}`}>{fmtP(e.est)}</td>
                          {study.horizons.map((h, hi) => {
                            const val = e.fwd[measure][hi];
                            return <td key={h} className={`px-2 py-1 text-right ${sgnCls(val)}`}>{fmtP(val)}</td>;
                          })}
                          <td className="px-2 py-1 whitespace-nowrap">
                            <button onClick={() => onAttr(e.ticker)} className="text-[10px] px-1 text-sky-300 hover:underline" title="Open on the Attribution page">Attr</button>
                            <button onClick={() => onChart(e.ticker)} className="text-[10px] px-1 text-muted-foreground hover:text-foreground" title="Charts with every trigger marked">Chart</button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}

          <details className="text-[10px] text-muted-foreground">
            <summary className="cursor-pointer">How the study works</summary>
            <div className="mt-1 space-y-1 max-w-4xl">
              <p>Each name is checked on every day of the history window. A day counts as an event when the condition is met{edgeOnly ? " for the first time after not being met" : ""}, and the same name can't trigger again for {cooldown} trading days. All conditions use only data up to that day.</p>
              <p><b>vs Peers</b> subtracts an equal-weight index of the other names in the same peer group over the same days; <b>vs Scope</b> uses every other name in the scope; <b>vs own drift</b> subtracts the name's average daily return × days (from its full history, so it's slightly in-sample). REITs drift upward, so <b>Absolute</b> returns make most setups look bullish; judge a setup by its edge over the baseline.</p>
              <p><b>All-days</b> = the same measure from every 10th day of every name (no condition). <b>vs all days</b> = event average − all-days average. The <b>t‑stat (by month)</b> groups events by calendar month before testing, because names that trigger in the same week move together; plain t-stats on overlapping events overstate significance. Treat |t| ≥ 2 as the bar and check the By year breakdown for consistency.</p>
              <p><b>Fiscal-year roll:</b> FY1 / FY2 estimates step forward a year when Q4 results are reported (mostly February). With <b>FY roll adj</b> on (default) that step is removed from Est and booked to the multiple, so only genuine revisions count; turn it off to see the raw series.</p>
            </div>
          </details>
        </>
      )}
    </div>
  );
}
