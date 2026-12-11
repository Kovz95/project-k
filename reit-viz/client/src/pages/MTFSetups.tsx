// Multi-Timeframe Setups — cross-timeframe confluence analysis.
//
// Auto-discovers which cross-timeframe / cross-indicator condition
// conjunctions (e.g. "hourly RSI > 70 AND daily close < SMA200 → short")
// were historically most predictive, lets the user test custom combos, and
// shows the CURRENT setup grid. Scan scope: a single ticker, a filtered
// universe (classifications + country/exchange), an explicit ticker list, a
// single A/B pair ratio, or all pair combos of a leg set. Engine in
// lib/mtfEngine, conditions in lib/mtfConditions, data + no-lookahead
// alignment in lib/mtfData.

import { metricCoverageSymbols } from "@/lib/useMetricCoverage";
import { usePersistedExpanded } from "@/lib/usePersistedExpanded";
import { useState, useEffect, useRef, useMemo, useCallback, Fragment } from "react";
import { fetchWorkbookTickers } from "@/lib/fetchWorkbookTickers";
import { U as UnifiedTickerPicker } from "@/components/UnifiedTickerPicker";
import { useTableSort, SortHeader } from "@/lib/useTableSort";
import { useWorkspaceState } from "@/lib/workspaceState";
import { useWorkspaceTab } from "@/lib/workspaceContext";
import { formatHitRate, hitRateColorClass } from "@/lib/signalUtils";
import { splitPairSymbol } from "@/lib/pairSymbol";
import { emitChartSignals } from "@/lib/chartBridge";
import { useGroupScope } from "@/lib/useGroupScope";
import { inSelection, LARGE_RUN_NAMES, type ScopeRow } from "@/lib/groupScope";
import { GroupScopeControl } from "@/components/GroupScopeControl";
import { TableWindow, SpacerRow } from "@/components/TableWindow";
import { SkippedNames, type SkippedName } from "@/components/SkippedNames";
import { RUN_LANES, scopeTargets } from "@/lib/boundedRun";
import { useBasketScope, BasketScopeSelect, BasketPriceOnlyNote } from "@/components/BasketScopeSelect";
import { useBasketOutsiders } from "@/lib/basketMembers";
import { usePairComboPicker } from "@/lib/usePairComboPicker";
import { buildMtfBundle, buildPairMtfBundle, buildMetricMtfBundle, primeDailyMetrics, type MtfBundle, type Timeframe } from "@/lib/mtfData";
import MetricChangeControl from "@/components/MetricChangeControl";
import { normalizeMetricParam, isPriceMetric } from "@shared/metricChange";
import { sendConfigToCharts } from "@/lib/chartIndicatorHandoff";
import { OHLC_FAMILIES } from "@/lib/mtfConditions";
import {
  MTF_CONDITIONS,
  conditionInstances,
  computeConditionMatrix,
  type ConditionInstance,
} from "@/lib/mtfConditions";
import {
  runMtfScan,
  evaluateForwardStats,
  conjunctionEntries,
  horizonsForBase,
  defaultsForBase,
  baseSeriesOf,
  baseDatesOf,
  baseOutcomeOf,
  DEFAULT_MTF_SETTINGS,
  type MtfBase,
  type MtfSettings,
  type MtfSetupRow,
  type MtfDirection,
  type MtfScanResult,
} from "@/lib/mtfEngine";
import { Play, Loader2, Layers, LineChart, ChevronDown, ChevronRight, Flame } from "lucide-react";
import { PagePresets } from "@/components/PagePresets";
import { useUniversePin } from "@/lib/universePin";
import { UniversePinBanner } from "@/components/UniversePinBanner";
import { AlertMeButton } from "@/components/AlertMeButton";
import { useAlertApply } from "@/lib/alerts";
import { CreateAlertButton } from "@/stock-alerts/viz/create-alert";
import { setupAlertPrefill } from "@/stock-alerts/viz/setup-prefill";
import { parseLegKey } from "@/stock-alerts/viz/condition-bridge";
import { MTF_SETUP_HANDOFF, type MtfSetupHandoff } from "@/stock-alerts/viz/setup-handoff";
import { OpenInChartsButton } from "@/components/OpenInChartsButton";
import DateInput from "@/components/DateInput";
import { useColumnFilters, type FilterColumn } from "@/lib/columnFilters";
import { ColumnFilterBar, ColumnFilterButton } from "@/components/ColumnFilter";
import { Hinted, HintExplainer } from "@/components/Hinted";
import { getHint } from "@/lib/hints/types";
import { G } from "@/lib/columns/glossary";
import "@/lib/hints/mtfSetups"; // registers the page's control hints

const TF_LABEL: Record<Timeframe, string> = { H: "Hourly", D: "Daily", W: "Weekly", M: "Monthly" };
const TF_CHIP_CLASS: Record<Timeframe, string> = {
  H: "border-amber-500/40 bg-amber-500/10 text-amber-800 dark:text-amber-400",
  D: "border-sky-500/40 bg-sky-500/10 text-sky-400",
  W: "border-violet-500/40 bg-violet-500/10 text-violet-400",
  M: "border-rose-500/40 bg-rose-500/10 text-rose-400",
};

type ScanScope = "single" | "universe" | "list" | "pair" | "combos";
type ScanTarget = { kind: "ticker"; ticker: string } | { kind: "pair"; a: string; b: string };

const SCOPE_LABEL: Record<ScanScope, string> = {
  single: "Single",
  universe: "Universe",
  list: "Ticker list",
  pair: "Pair",
  combos: "Pair combos",
};

/** In multi-symbol runs keep only each symbol's best rows (by hit rate). */
const PER_SYMBOL_KEEP = 300;
/** Past 100 symbols the per-symbol keep shrinks so the run holds about this many
 *  rows. Every symbol still gets its best rows. */
const MAX_KEPT_ROWS = 30000;
const MIN_PER_SYMBOL_KEEP = 20;
const perSymbolKeep = (symbols: number) => Math.max(MIN_PER_SYMBOL_KEEP, Math.min(PER_SYMBOL_KEEP, Math.floor(MAX_KEPT_ROWS / symbols)));

/** A saved custom combo: symbol (ticker or A/B pair), legs, and direction. */
interface MtfBookmark {
  name: string;
  symbol: string;
  legKeys: string[];
  direction: MtfDirection;
}

/** Add Alert pre-fill for a setup: its conditions go with it, unless they read a metric (alerts read prices). */
function alertPrefillOf(r: MtfSetupRow) {
  const name = r.legs.map((l) => l.label).join(" + ");
  if (r.source) return { symbol: r.symbol, from: `MTF Setups: ${name}`, note: `Conditions not carried over: they read ${r.source}, and alerts read prices.` };
  return setupAlertPrefill(r.symbol, r.legs.map((l) => ({ id: l.def.id, tf: l.tf })), `MTF Setups: ${name}`);
}

const BOOKMARKS_KEY = "reit-viz:mtf-bookmarks";

// Starter bookmarks: the strongest active setups from the 2026-07-24 full-
// universe scan (best qualified setup per REIT by t-stat, N ≥ 30).
const DEFAULT_BOOKMARKS: MtfBookmark[] = [
  { name: "MAA dip-buy (t 5.8)", symbol: "MAA", direction: "long",
    legKeys: ["dmi_bear@D", "ichi_tk_bull@W", "cross_frama_bear@D"] },
  // AVB merged into Vivmark (VMRK) 2026-08-17; the setup was scanned on AVB
  // but the successor listing carries the book-mark forward.
  { name: "VMRK shallow-dip (ex-AVB, t 5.6)", symbol: "VMRK", direction: "long",
    legKeys: ["stoch_ob@W", "px_lt_hma21@W", "cross_kama_bull@D"] },
  { name: "GLPI capitulation (t 5.1)", symbol: "GLPI", direction: "long",
    legKeys: ["px_lt_sma50@D", "cross_frama_bear@W", "st_bear@D"] },
  { name: "SUI deep-value (t 5.0)", symbol: "SUI", direction: "long",
    legKeys: ["ichi_below@D", "cross_lsma_bear@W", "cross_sma_bear@D"] },
];

/** Per-browser durable bookmarks; defaults seed a browser that has none. */
function loadBookmarks(): MtfBookmark[] {
  try {
    const raw = localStorage.getItem(BOOKMARKS_KEY);
    if (raw) {
      const p = JSON.parse(raw);
      if (Array.isArray(p)) {
        return p.filter((b) => b && typeof b.symbol === "string" && Array.isArray(b.legKeys) && b.legKeys.length >= 2);
      }
    }
  } catch {}
  return [...DEFAULT_BOOKMARKS];
}

// Column filters for the discovered-setups table. Hit%/Win% are 0–1 fractions
// shown as % → filter in the shown %; Avg is already in %.
// Plain-English headers (docs/plain-english-headers-plan.md §E12): ONE label per
// column for the <th>, the filter chips and popovers. Hover definitions live in
// lib/hints/mtfSetups.ts (`mtf-col-*`). Keys never change.
function mtfLabels(h: string): Record<string, string> {
  return {
    symbol: "Symbol", legs: "Setup", direction: "Trade",
    hitRate: G.hitTarget(h), winRate: G.rightSign(h), avgReturn: `Avg return ${h} %`, tStat: G.tStat,
    occurrences: "Entries", freqPerYear: "Entries / yr", lastFiredLabel: "Last fired", activeNow: G.liveNow,
  };
}
function mtfColumns(h: string): FilterColumn<MtfSetupRow>[] {
  const L = mtfLabels(h);
  return [
    { key: "symbol", type: "text", label: L.symbol, get: (r) => r.symbol },
    { key: "legs", type: "text", label: L.legs, get: (r) => r.legs.map((l) => l.label).join(" + ") },
    { key: "direction", type: "cat", label: L.direction, get: (r) => r.direction },
    { key: "hitRate", type: "num", label: L.hitRate, get: (r) => (Number.isFinite(r.hitRate) ? r.hitRate * 100 : null) },
    { key: "winRate", type: "num", label: L.winRate, get: (r) => (Number.isFinite(r.winRate) ? r.winRate * 100 : null) },
    { key: "avgReturn", type: "num", label: L.avgReturn, get: (r) => r.avgReturn },
    { key: "tStat", type: "num", label: L.tStat, get: (r) => r.tStat },
    { key: "occurrences", type: "num", label: L.occurrences, get: (r) => r.occurrences },
    { key: "freqPerYear", type: "num", label: L.freqPerYear, get: (r) => r.freqPerYear },
    // Monthly bases label entries "YYYY-MM" — pad so date comparisons work.
    { key: "lastFiredLabel", type: "date", label: L.lastFiredLabel, get: (r) => (/^\d{4}-\d{2}$/.test(r.lastFiredLabel ?? "") ? `${r.lastFiredLabel}-01` : r.lastFiredLabel) },
    { key: "activeNow", type: "bool", label: L.activeNow, get: (r) => r.activeNow },
  ];
}

function fmtPct(v: number | null | undefined, d = 1): string {
  if (v == null || !Number.isFinite(v)) return "—";
  return `${v >= 0 ? "+" : ""}${v.toFixed(d)}%`;
}
function retColor(v: number | null | undefined): string {
  if (v == null || !Number.isFinite(v)) return "text-muted-foreground";
  return v >= 0 ? "text-green-400" : "text-red-400";
}

export default function MTFSetups() {
  const [workbookTickers, setWorkbookTickers] = useState<any[]>([]);
  useEffect(() => {
    let active = true;
    fetchWorkbookTickers().then((t: any[]) => { if (active) setWorkbookTickers(t); }).catch(() => {});
    return () => { active = false; };
  }, []);

  const [ticker, setTicker] = useState("VMRK");
  // The default name may not exist in the loaded dataset (VMRK is Bloomberg-only;
  // FactSet mode still has EQR/AVB): fall back to the first universe name.
  // A symbol handed over by "Test this setup" may be outside the workbook: keep it.
  const handedOver = useRef(false);
  useEffect(() => {
    if (!workbookTickers.length || handedOver.current) return;
    if (!workbookTickers.some((t: any) => String(t?.ticker ?? t).toUpperCase() === ticker.toUpperCase())) {
      setTicker(String(workbookTickers[0]?.ticker ?? workbookTickers[0]));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [workbookTickers]);

  // ── Scan scope ─────────────────────────────────────────────────────────────
  const [scope, setScope] = useState<ScanScope>("single");
  const group = useGroupScope(workbookTickers as ScopeRow[], "mtf");
  const [listTickers, setListTickers] = useState<string[]>([]);
  const [pairA, setPairA] = useState("");
  const [pairB, setPairB] = useState("");
  const combo = usePairComboPicker(workbookTickers, scope === "combos", "mtf-setups");

  const basketScope = useBasketScope("reit-viz:basket-scope:mtf-setups");
  const universePin = useUniversePin();
  const basketOutside = useBasketOutsiders(basketScope.members, workbookTickers, group.pool);
  const basketExtras = useMemo(() => inSelection(basketOutside, group.selection), [basketOutside, group.selection]);
  // Universe scope under the live definition (group, basket, outsiders).
  const liveUniverseTickers = useMemo(() => {
    if (scope !== "universe") return [];
    return scopeTargets(group.rowsWithBasket(!!basketScope.members), { inScope: basketScope.inScope, manual: group.manual, extras: basketExtras }).map((t) => t.ticker.toUpperCase());
  }, [scope, group.members, group.rowsWithBasket, group.manual, basketScope.members, basketScope.inScope, basketExtras]);
  // Broadest names (whole group pool + basket outsiders): a template's exact saved list picks from these.
  const universePoolTickers = useMemo(() => {
    if (scope !== "universe") return [];
    return scopeTargets(group.pool, { inScope: () => true, manual: new Set<string>(), extras: basketOutside }).map((t) => t.ticker.toUpperCase());
  }, [scope, group.pool, basketOutside]);
  const universeTickers = useMemo(
    () => (universePin.exact ? universePin.pick(universePoolTickers, (t) => t) : liveUniverseTickers),
    [universePin.exact, universePin.pick, universePoolTickers, liveUniverseTickers],
  );

  const scanTargets = useMemo<ScanTarget[]>(() => {
    switch (scope) {
      case "single":
        return ticker ? [{ kind: "ticker", ticker }] : [];
      case "universe":
        return universeTickers.map((t) => ({ kind: "ticker" as const, ticker: t }));
      case "list":
        return listTickers.map((t) => ({ kind: "ticker" as const, ticker: t }));
      case "pair":
        return pairA && pairB && pairA !== pairB ? [{ kind: "pair", a: pairA, b: pairB }] : [];
      case "combos":
        return combo.pairs.map((p) => ({ kind: "pair" as const, a: p.a, b: p.b }));
    }
  }, [scope, ticker, universeTickers, listTickers, pairA, pairB, combo.pairs]);

  const [settings, setSettings] = useState<MtfSettings>({ ...DEFAULT_MTF_SETTINGS });
  const set = useCallback(<K extends keyof MtfSettings>(k: K, v: MtfSettings[K]) => {
    setSettings((prev) => ({ ...prev, [k]: v }));
  }, []);
  const setBaseTf = useCallback((baseTf: MtfBase) => {
    setSettings((prev) => ({ ...prev, baseTf, ...defaultsForBase(baseTf) }));
  }, []);

  // Ratios move roughly half as much as outright prices, so the 3% default
  // target finds ~nothing on pair scopes. Swap 3% ↔ 1.5% when crossing the
  // pair boundary — but only between the two defaults, never over a custom
  // value the user typed.
  const PAIR_DEFAULT_TARGET = 1.5;
  const changeScope = useCallback((s: ScanScope) => {
    setScope((prev) => {
      const wasPair = prev === "pair" || prev === "combos";
      const isPair = s === "pair" || s === "combos";
      if (isPair !== wasPair) {
        setSettings((st) => {
          if (isPair && st.targetPct === DEFAULT_MTF_SETTINGS.targetPct) return { ...st, targetPct: PAIR_DEFAULT_TARGET };
          if (!isPair && st.targetPct === PAIR_DEFAULT_TARGET) return { ...st, targetPct: DEFAULT_MTF_SETTINGS.targetPct };
          return st;
        });
      }
      return s;
    });
  }, []);

  // ── Ambient bundle (single & pair scopes — feeds the grid + custom combo) ──
  const [bundle, setBundle] = useState<MtfBundle | null>(null);
  const [bundleErr, setBundleErr] = useState<string | null>(null);
  const [bundleLoading, setBundleLoading] = useState(false);
  const ambientLabel = scope === "pair" ? (pairA && pairB ? `${pairA}/${pairB}` : "") : ticker;
  // Conditions on a metric (P15): single names only; pairs keep their ratio.
  const metricSel = scope === "pair" || scope === "combos" ? null : settings.condMetric ?? null;
  useEffect(() => {
    let active = true;
    setBundle(null);
    setBundleErr(null);
    setScan(null);
    if (scope !== "single" && scope !== "pair") { setBundleLoading(false); return; }
    if (scope === "pair" && (!pairA || !pairB || pairA === pairB)) { setBundleLoading(false); return; }
    // Single-name scope waits for the universe list so the default name has been
    // checked against it (see the fallback effect above): no fetch for a name
    // this data mode doesn't have.
    if (scope === "single" && !workbookTickers.some((t: any) => String(t?.ticker ?? t).toUpperCase() === ticker.toUpperCase())) {
      setBundleLoading(false); // not (yet) in this universe — the fallback effect picks a name
      return;
    }
    setBundleLoading(true);
    (scope === "pair" ? buildPairMtfBundle(pairA, pairB) : metricSel ? buildMetricMtfBundle(ticker, metricSel) : buildMtfBundle(ticker))
      .then((b) => { if (active) setBundle(b); })
      .catch((e) => { if (active) setBundleErr(String(e?.message ?? e)); })
      .finally(() => { if (active) setBundleLoading(false); });
    return () => { active = false; };
  }, [ticker, scope, pairA, pairB, workbookTickers.length > 0, metricSel]);

  const effectiveBase: MtfBase = settings.baseTf === "H" && bundle && !bundle.hourly ? "D" : settings.baseTf;

  // ── Scan ───────────────────────────────────────────────────────────────────
  const [scan, setScan] = useState<MtfScanResult | null>(null);
  const [scanning, setScanning] = useState(false);
  // "As of": scan the bars up to this date (what the scan showed that day); the
  // ambient bundle is rebuilt as-of for the run. Empty = today.
  const [asOf, setAsOf] = useState("");
  const [progress, setProgress] = useState({ done: 0, total: 0 });
  const [progressLabel, setProgressLabel] = useState("");
  const [scanNote, setScanNote] = useState<string | null>(null);
  const [skipped, setSkipped] = useState<SkippedName[]>([]);
  const cancelRef = useRef(false);

  const handleRun = async () => {
    if (scanTargets.length === 0) return;
    setScanning(true);
    cancelRef.current = false;
    setScan(null);
    setScanNote(null);
    setSkipped([]);
    const multi = scanTargets.length > 1;
    const keep = perSymbolKeep(scanTargets.length);
    // Only an Hourly base reads hourly bars.
    const loadOpts = { skipHourly: multi && settings.baseTf !== "H" };
    // A metric run over many names batch-loads the metric once (P15).
    if (metricSel && multi) await primeDailyMetrics(scanTargets.filter((t) => t.kind === "ticker").map((t) => (t as any).ticker), metricSel);
    const load = (t: ScanTarget): Promise<MtfBundle> => t.kind === "ticker"
      ? scope === "single" && bundle && !asOf ? Promise.resolve(bundle) : metricSel ? buildMetricMtfBundle(t.ticker, metricSel, asOf || undefined) : buildMtfBundle(t.ticker, asOf || undefined, loadOpts)
      : scope === "pair" && bundle && !asOf ? Promise.resolve(bundle) : buildPairMtfBundle(t.a, t.b, asOf || undefined, loadOpts);
    // The engine is CPU work, so symbols run in turn while the next few load.
    const loading = new Map<number, Promise<MtfBundle | string>>();
    let nextLoad = 0;
    const qualified: MtfSetupRow[] = [];
    let combosEvaluated = 0;
    let baseBars = 0;
    let spanYears = 0;
    const failed: SkippedName[] = [];
    try {
      for (let i = 0; i < scanTargets.length && !cancelRef.current; i++) {
        while (nextLoad < scanTargets.length && nextLoad < i + RUN_LANES) {
          loading.set(nextLoad, load(scanTargets[nextLoad]).catch((e) => String(e?.message ?? e)));
          nextLoad++;
        }
        const t = scanTargets[i];
        const label = t.kind === "ticker" ? t.ticker : `${t.a}/${t.b}`;
        setProgressLabel(multi ? `${label} (${i + 1}/${scanTargets.length})` : label);
        const b = await loading.get(i)!;
        loading.delete(i);
        if (typeof b === "string") {
          failed.push({ ticker: label, reason: b });
          continue;
        }
        // runMtfScan itself falls back to the Daily base per bundle when a
        // symbol has no usable hourly data.
        const res = await runMtfScan({
          bundle: b,
          settings,
          onProgress: (done, total) => setProgress({ done, total }),
          cancelRef,
        });
        combosEvaluated += res.combosEvaluated;
        baseBars = Math.max(baseBars, res.baseBars);
        spanYears = Math.max(spanYears, res.spanYears);
        qualified.push(
          ...(multi
            ? [...res.qualified].sort((x, y) => y.hitRate - x.hitRate).slice(0, keep)
            : res.qualified),
        );
      }
      setScan({ qualified, combosEvaluated, baseBars, spanYears });
      setScanHorizon(settings.horizonLabel);
      setSkipped(failed);
      const notes: string[] = [];
      if (failed.length) notes.push(`${failed.length} symbol${failed.length > 1 ? "s" : ""} skipped (no data)`);
      if (multi) notes.push(`kept each symbol's top ${keep} by hit rate`);
      setScanNote(notes.length ? notes.join(" · ") : null);
    } finally {
      setScanning(false);
    }
  };

  // ── Current Setup grid ─────────────────────────────────────────────────────
  // Collapsed by default — 120 conditions make the full grid a wall; the
  // memo is gated on gridOpen so a collapsed grid also skips the compute.
  const [gridOpen, setGridOpen] = useState(false);
  const liveGrid = useMemo(() => {
    if (!bundle || !gridOpen) return [];
    return MTF_CONDITIONS.map((def) => {
      const cells = (["H", "D", "W", "M"] as Timeframe[]).map((tf) => {
        if (!def.tfs.includes(tf)) return null;
        if (bundle.closeOnly && OHLC_FAMILIES.has(def.family)) return { on: null as boolean | null, value: "n/a" };
        const tfs = tf === "H" ? bundle.hourly : tf === "D" ? bundle.daily : tf === "W" ? bundle.weekly : bundle.monthly;
        if (!tfs) return { on: null as boolean | null, value: null as string | null };
        const states = def.compute(tfs);
        return { on: states[states.length - 1], value: def.liveValue?.(tfs) ?? null };
      });
      return { def, cells };
    });
  }, [bundle, gridOpen]);

  // ── Custom combo builder ───────────────────────────────────────────────────
  const instances = useMemo(() => (bundle ? conditionInstances(bundle) : []), [bundle]);
  const [customLegs, setCustomLegs] = useState<string[]>(["", "", ""]);
  const [customDir, setCustomDir] = useState<MtfDirection>("long");
  const [customRow, setCustomRow] = useState<MtfSetupRow | null>(null);
  const [customErr, setCustomErr] = useState<string | null>(null);
  /** Cumulative signed return (%) after each accepted entry, at the qualification horizon. */
  const [customSpark, setCustomSpark] = useState<{ label: string; cum: number[] }>({ label: "", cum: [] });

  const evaluateCustom = () => {
    if (!bundle) return;
    setCustomErr(null);
    setCustomRow(null);
    setCustomSpark({ label: "", cum: [] });
    const legs = customLegs
      .filter(Boolean)
      .map((k) => instances.find((i) => i.key === k))
      .filter(Boolean) as ConditionInstance[];
    if (legs.length < 1) { setCustomErr("Pick at least one condition."); return; }
    const matrix = computeConditionMatrix(bundle, effectiveBase, legs);
    const states = legs.map((l) => matrix.get(l.key)!).filter(Boolean);
    if (states.length !== legs.length) { setCustomErr("A leg is unavailable for this base timeframe."); return; }
    const { entries, state } = conjunctionEntries(states);
    if (entries.length === 0) { setCustomErr("This combination never turned on in the available history."); return; }
    const base = baseSeriesOf(bundle, effectiveBase);
    const horizons = horizonsForBase(effectiveBase);
    const outCloses = baseOutcomeOf(bundle, effectiveBase);
    const { rows, acceptedIndices } = evaluateForwardStats(
      outCloses, entries, customDir, settings.targetPct / 100, settings.cooldownBars, horizons,
    );
    const q = rows.find((r) => r.horizon === settings.horizonLabel) ?? rows[0];
    const baseDates = baseDatesOf(bundle, effectiveBase);
    const entryLabelOf = (idx: number) => baseDates[idx];
    const firstDate = baseDates[0];
    const lastDate = entryLabelOf(base.keys.length - 1);
    const spanYears = Math.max(
      (new Date(lastDate).getTime() - new Date(firstDate).getTime()) / (365.25 * 24 * 3600 * 1000),
      0.25,
    );
    const lastFiredIdx = entries[entries.length - 1];
    const qBars = (horizons.find((h) => h.label === q.horizon) ?? horizons[0]).bars;
    const spark: number[] = [];
    let cum = 0;
    for (const e of acceptedIndices) {
      const entry = base.closes[e];
      const exit = base.closes[e + qBars];
      if (!(entry > 0) || !(exit > 0)) continue;
      const ret = (exit / entry - 1) * 100;
      cum += customDir === "long" ? ret : -ret;
      spark.push(cum);
    }
    setCustomSpark({ label: q.horizon, cum: spark });
    setCustomRow({
      key: `${bundle.ticker}|${legs.map((l) => l.key).sort().join("+")}|${customDir}`,
      symbol: bundle.ticker,
      legs,
      direction: customDir,
      rows,
      hitRate: q.hitRate,
      winRate: q.winRate,
      avgReturn: q.avgReturn,
      tStat: q.tStat,
      occurrences: q.count,
      freqPerYear: acceptedIndices.length / spanYears,
      lastFiredIdx,
      lastFiredLabel: entryLabelOf(lastFiredIdx),
      activeNow: state[state.length - 1] === true,
      entryLabels: [...new Set(entries.slice(-20).map(entryLabelOf))],
      ...(bundle.closeOnly ? { source: bundle.closeOnly } : {}),
    });
  };

  // ── Combo bookmarks (durable, per-browser; defaults seed empty browsers) ──
  const [bookmarks, setBookmarks] = useState<MtfBookmark[]>(() => loadBookmarks());
  const persistBookmarks = (next: MtfBookmark[]) => {
    setBookmarks(next);
    try { localStorage.setItem(BOOKMARKS_KEY, JSON.stringify(next)); } catch {}
  };
  // Applying a bookmark switches symbol/scope, then auto-evaluates once the
  // (possibly new) bundle is in.
  const [pendingEval, setPendingEval] = useState(false);
  useEffect(() => {
    if (pendingEval && bundle && !bundleLoading) {
      setPendingEval(false);
      evaluateCustom();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingEval, bundle, bundleLoading]);

  const applyBookmark = (b: MtfBookmark) => {
    if (b.symbol.includes("/")) {
      const [a, x] = b.symbol.split("/");
      changeScope("pair");
      setPairA(a);
      setPairB(x);
    } else {
      changeScope("single");
      setTicker(b.symbol);
    }
    setCustomLegs([...b.legKeys, "", "", ""].slice(0, 3));
    setCustomDir(b.direction);
    setPendingEval(true);
  };

  // "Test this setup" on the Stock Alerts pages (stock-alerts/viz/test-setup.tsx).
  const [testNote, setTestNote] = useState<string | null>(null);
  const customRef = useRef<HTMLDivElement>(null);
  useAlertApply(MTF_SETUP_HANDOFF, (h: MtfSetupHandoff) => {
    const tfs = h.legKeys.map((k) => parseLegKey(k)?.tf);
    const base = (["H", "D", "W", "M"] as const).find((t) => tfs.includes(t));
    handedOver.current = true;
    // Alerts read prices: a metric picked here earlier would change the conditions.
    setSettings(({ condMetric: _c, ...rest }) => rest);
    if (base) setBaseTf(base);
    applyBookmark({ name: "", symbol: h.symbol, legKeys: h.legKeys, direction: "long" });
    setTestNote(
      `From Stock Alerts: ${h.symbol}.${h.leftOut?.length ? ` Not tested, because Setups has no match for them: ${h.leftOut.join("; ")}.` : ""}`,
    );
  });
  useEffect(() => {
    if (testNote && customRow) customRef.current?.scrollIntoView({ block: "nearest" });
  }, [testNote, customRow]);

  const saveCurrentCombo = () => {
    const legs = customLegs.filter(Boolean);
    if (legs.length < 1 || !ambientLabel) return;
    const name = window.prompt("Bookmark name:", `${ambientLabel} ${customDir} (${legs.map((k) => k.split("@")[0]).join("+")})`);
    if (!name?.trim()) return;
    persistBookmarks([...bookmarks, { name: name.trim(), symbol: ambientLabel, legKeys: legs, direction: customDir }]);
  };

  // ── Table ──────────────────────────────────────────────────────────────────
  const sort = useTableSort<MtfSetupRow>("hitRate", "desc", "desc", "mtf-setups");
  const sortApply = sort.apply;
  const [expandedKey, setExpandedKey] = usePersistedExpanded<string | null>("mtf-setups", null);
  const [onlyActive, setOnlyActive] = useState(false);
  // Horizon the shown stats were computed at (set when a scan runs; falls back to the setting).
  const [scanHorizon, setScanHorizon] = useState<string | null>(null);
  const colH = scanHorizon ?? settings.horizonLabel;
  const mtfCols = useMemo(() => mtfColumns(colH), [colH]);
  const mtfL = useMemo(() => mtfLabels(colH), [colH]);
  const cf = useColumnFilters(mtfCols, { persistKey: "mtf-setups" });

  const baseRows = useMemo(() => {
    const rows = scan?.qualified ?? [];
    return onlyActive ? rows.filter((r) => r.activeNow) : rows;
  }, [scan, onlyActive]);

  const visibleRows = useMemo(() => {
    return sortApply(cf.apply(baseRows), (row, key) => {
      switch (key) {
        case "symbol": return row.symbol;
        case "legs": return row.legs.map((l) => l.label).join(" + ");
        case "direction": return row.direction;
        case "lastFiredLabel": return row.lastFiredLabel;
        case "activeNow": return row.activeNow ? 1 : 0;
        default: return row[key as keyof MtfSetupRow] as number;
      }
    });
  }, [baseRows, cf.apply, sortApply]);

  // Net bias: active qualified setups, sign × (win−0.5) × confidence(N).
  const bias = useMemo(() => {
    const active = (scan?.qualified ?? []).filter((r) => r.activeNow);
    let score = 0;
    let longs = 0;
    let shorts = 0;
    for (const r of active) {
      const s = (r.direction === "long" ? 1 : -1) * (r.winRate - 0.5) * Math.min(1, r.occurrences / 20);
      score += s;
      if (r.direction === "long") longs++;
      else shorts++;
    }
    return { score, longs, shorts, label: Math.abs(score) < 0.1 ? "Mixed" : score > 0 ? "Long" : "Short" };
  }, [scan]);

  const openOnChart = (r: MtfSetupRow) => {
    const signalsFor = (ticker: string) => ({
      ticker,
      label: `${r.legs.map((l) => l.label).join(" + ")} (${r.direction})`,
      signals: r.entryLabels.map((date) => ({
        ticker,
        date,
        direction: r.direction === "long" ? "up" : "down",
        label: "MTF setup",
      })),
    });
    if (r.symbol.includes("/")) {
      // Pair rows: reuse the Pair Ratios → Charts hand-off (Dashboard drains
      // reit-viz:pair-to-charts on mount and builds the A/B RELVAL ratio
      // pane). Entry markers piggyback on the chartBridge sessionStorage
      // slot keyed by leg A — the RELVAL pane's anchor ticker — so ChartArea
      // draws them as the usual vertical signal lines.
      // basket legs can contain "/"-free colons and spaces; never naive-split (P5)
      const [a, b] = splitPairSymbol(r.symbol) ?? (r.symbol.split("/") as [string, string]);
      try {
        sessionStorage.setItem("reit-viz:pair-to-charts", JSON.stringify({ tickerA: a, tickerB: b, metric: "close" }));
        sessionStorage.setItem(`reit-viz:chart-signals:${a.toUpperCase()}`, JSON.stringify(signalsFor(a.toUpperCase())));
      } catch {}
      window.location.hash = "#/";
      return;
    }
    if (r.source) {
      // Conditions found on a metric (P15): open that metric's chart with the entries.
      sendConfigToCharts({
        ticker: r.symbol,
        series: { kind: "metric", metric: r.source },
        label: `${r.legs.map((l) => l.label).join(" + ")} on ${r.source} (${r.direction})`,
        source: "research:mtf",
        indicators: [],
        signals: r.entryLabels.map((date) => ({ date, direction: r.direction === "long" ? "up" : "down", label: "MTF setup" })),
      });
      return;
    }
    emitChartSignals(signalsFor(r.symbol));
  };

  // ── Workspace persistence (controls only) ─────────────────────────────────
  const serialize = useCallback(
    () => ({
      ticker, settings, customLegs, customDir, onlyActive, gridOpen,
      scope, listTickers, pairA, pairB,
      groupScope: group.serialize(),
      combo: combo.serialize(),
      colFilters: cf.filters,
      universePin: universePin.serialize(),
    }),
    [universePin.serialize, ticker, settings, customLegs, customDir, onlyActive, gridOpen, scope, listTickers, pairA, pairB, group.serialize, combo, cf.filters],
  );
  const hydrate = useCallback((s: any) => {
    if (typeof s?.ticker === "string" && s.ticker) setTicker(s.ticker);
    if (s?.settings && typeof s.settings === "object") {
      const merged: MtfSettings = { ...DEFAULT_MTF_SETTINGS, ...s.settings };
      // Presets saved before freqFloorPerYear existed inherit the daily
      // default (2/yr), which qualifies nothing on a monthly base — backfill
      // the base-appropriate floor.
      if (s.settings.freqFloorPerYear == null) merged.freqFloorPerYear = defaultsForBase(merged.baseTf).freqFloorPerYear;
      setSettings(merged);
    }
    if (Array.isArray(s?.customLegs)) setCustomLegs([...s.customLegs, "", "", ""].slice(0, 3));
    if (s?.customDir === "long" || s?.customDir === "short") setCustomDir(s.customDir);
    if (typeof s?.onlyActive === "boolean") setOnlyActive(s.onlyActive);
    if (typeof s?.gridOpen === "boolean") setGridOpen(s.gridOpen);
    if (typeof s?.scope === "string" && s.scope in SCOPE_LABEL) setScope(s.scope as ScanScope);
    if (Array.isArray(s?.listTickers)) setListTickers(s.listTickers.filter((t: any) => typeof t === "string"));
    if (typeof s?.pairA === "string") setPairA(s.pairA);
    if (typeof s?.pairB === "string") setPairB(s.pairB);
    if (s?.groupScope) group.hydrate(s.groupScope);
    // State saved before the group scope: always the workbook.
    else if (s?.classFilters) group.hydrate({ source: "workbook", filters: s.classFilters });
    if (s?.combo) combo.hydrate(s.combo);
    if (s?.colFilters !== undefined) cf.setAll(s.colFilters);
    if (s && typeof s === "object" && "universePin" in s) universePin.hydrate(s.universePin);
  }, [combo.hydrate, cf.setAll, group.hydrate, universePin.hydrate]);
  useWorkspaceState("mtf-setups", serialize, hydrate);

  // ── Saved workspace: same controls + geo/basket scope + table sort (scan
  // results / custom-eval rows are run output and are not saved).
  const comboSerialize = combo.serialize;
  const serializeWorkspace = useCallback(() => ({
    ticker, settings, customLegs, customDir, onlyActive, gridOpen,
    scope, listTickers, pairA, pairB,
    groupScope: group.serialize(),
    combo: comboSerialize(),
    colFilters: cf.filters,
    basketId: basketScope.basketId,
    sortKey: sort.sortKey,
    sortDir: sort.sortDir,
    asOf,
    universePin: universePin.serialize(),
  }), [universePin.serialize, asOf, ticker, settings, customLegs, customDir, onlyActive, gridOpen, scope, listTickers, pairA, pairB, group.serialize, comboSerialize, cf.filters, basketScope.basketId, sort.sortKey, sort.sortDir]);
  const restoreWorkspace = useCallback((s: any) => {
    if (!s || typeof s !== "object") return;
    hydrate(s);
    if (typeof s.asOf === "string") setAsOf(s.asOf);
    // Workspaces saved before the group scope kept geography here.
    if (!s.groupScope) group.hydrate({ nations: Array.isArray(s.geoNations) ? s.geoNations : undefined, exchanges: Array.isArray(s.geoExchanges) ? s.geoExchanges : undefined });
    if (typeof s.basketId === "string") basketScope.setBasketId(s.basketId);
    if (typeof s.sortKey === "string") sort.setSort(s.sortKey, s.sortDir === "asc" ? "asc" : "desc");
  }, [hydrate, group.hydrate, basketScope.setBasketId, sort.setSort]);
  useWorkspaceTab("mtf-setups", serializeWorkspace, restoreWorkspace);

  const horizonOptions = horizonsForBase(effectiveBase);
  const inputCls = "w-14 bg-background border border-border rounded px-1 py-0.5 text-[11px]";

  // ── Render ─────────────────────────────────────────────────────────────────
  return (
    <div className="flex flex-col h-full bg-background text-foreground" data-testid="mtf-setups-page">
      {/* Controls */}
      <div className="flex flex-col gap-2 px-3 py-2 border-b border-border bg-card/30 flex-shrink-0">
        <div className="flex items-center gap-2 flex-wrap text-[11px]">
          <span className="inline-flex items-center gap-1 text-sm font-bold">
            <Layers className="w-4 h-4 text-primary" /> Multi-Timeframe Setups
          </span>
          <PagePresets
            storageKey="reit-viz:mtf-setups:presets"
            capture={serialize}
            apply={hydrate}
            testIdPrefix="mtf-presets"
            universe={() => (scope === "universe" ? universeTickers : null)}
            pin={universePin}
          />
          <span className="text-[10px] text-muted-foreground">
            Cross-timeframe confluence: which hourly/daily/weekly/monthly condition combos predicted moves, and what's on right now.
          </span>
        </div>
        <div className="flex items-center gap-2 flex-wrap text-[11px]">
          <div className="flex items-center rounded border border-border overflow-hidden" data-testid="mtf-scope">
            {(Object.keys(SCOPE_LABEL) as ScanScope[]).map((s) => (
              <Hinted key={s} id={`mtf-scope-${s}`}><button
                type="button"
                onClick={() => changeScope(s)}
                data-testid={`mtf-scope-${s}`}
                className={`px-2 py-0.5 text-[10px] font-mono ${scope === s ? "bg-primary/20 text-primary" : "text-muted-foreground hover:text-foreground"}`}
              >
                {SCOPE_LABEL[s]}
              </button></Hinted>
            ))}
          </div>
          <HintExplainer id="mtf-scope" />
          {scope === "single" && (
            <div className="min-w-[240px]">
              <UnifiedTickerPicker tickers={workbookTickers} value={ticker} onChange={setTicker} />
            </div>
          )}
          {scope === "pair" && (
            <>
              <div className="min-w-[180px]" data-testid="mtf-pair-a">
                <UnifiedTickerPicker tickers={workbookTickers} value={pairA} onChange={(t) => setPairA((t ?? "").toUpperCase())} />
              </div>
              <span className="text-muted-foreground">/</span>
              <div className="min-w-[180px]" data-testid="mtf-pair-b">
                <UnifiedTickerPicker tickers={workbookTickers} value={pairB} onChange={(t) => setPairB((t ?? "").toUpperCase())} />
              </div>
            </>
          )}
          <span className="flex items-center gap-1 text-[11px] text-muted-foreground" data-testid="mtf-metric-wrap">
            <Hinted id="mtf-metric" span hint={{ does: "What the conditions read: price (default) or a workbook metric, e.g. RSI, MA and 252-bar-range conditions on P/FFO FY2 across daily, weekly and monthly bars.", read: "On a metric, the bars are the metric carried onto price dates, close-only, daily and up (no hourly). Conditions that need highs / lows (stochastics, ADX / DMI, CCI, %R, Aroon, Supertrend, PSAR, Keltner, Donchian, Ichimoku) are off. Hit rate and returns are still measured on price.", note: "Single names only: pairs keep their ratio. Names whose metric is quarterly / monthly, has gaps or reaches zero or below are skipped. Changing it clears the scan." }}><span>Conditions on</span></Hinted>
            <MetricChangeControl
              metric={metricSel ?? "close"}
              onChange={(v) => {
                const m = normalizeMetricParam(v.metric);
                setScan(null); setSkipped([]); setScanNote(null);
                setSettings((prev) => { const { condMetric: _c, ...rest } = prev; return isPriceMetric(m) ? rest : { ...rest, condMetric: m }; });
              }}
              testIdPrefix="mtf-metric" hideChange disabled={scanning || scope === "pair" || scope === "combos"}
              pickerProps={{ symbols: scope === "single" ? metricCoverageSymbols(ticker) : undefined }}
            />
          </span>
          <div className="flex items-center rounded border border-border overflow-hidden">
            {(["M", "W", "D", "H"] as const).map((tf) => (
              <Hinted key={tf} id={`mtf-base-${tf}`} hint={tf === "H" && !!bundle && !bundle.hourly ? { does: "No usable 60-minute data for this symbol — the scan runs on the Daily base only." } : undefined}><button
                type="button"
                disabled={tf === "H" && !!bundle && !bundle.hourly}
                onClick={() => setBaseTf(tf)}
                data-testid={`mtf-base-${tf}`}
                className={`px-2 py-0.5 text-[10px] font-mono ${effectiveBase === tf ? "bg-primary/20 text-primary" : "text-muted-foreground hover:text-foreground disabled:opacity-40"}`}
              >
                {tf === "D" ? "Daily base" : tf === "H" ? "Hourly base" : tf === "W" ? "Weekly base" : "Monthly base"}
              </button></Hinted>
            ))}
          </div>
          <HintExplainer id="mtf-base" />
          <Hinted id="mtf-target-pct"><label className="flex items-center gap-1 text-muted-foreground">
            Target%
            <input type="number" min={0} step={1} value={settings.targetPct} className={inputCls} data-testid="mtf-target-pct"
              onChange={(e) => set("targetPct", parseFloat(e.target.value) || 0)} />
          </label></Hinted>
          <Hinted id="mtf-min-n"><label className="flex items-center gap-1 text-muted-foreground">
            Min N
            <input type="number" min={1} step={1} value={settings.minOccurrences} className={inputCls} data-testid="mtf-min-n"
              onChange={(e) => set("minOccurrences", Math.max(1, Math.round(parseFloat(e.target.value) || 1)))} />
          </label></Hinted>
          <Hinted id="mtf-hit-threshold"><label className="flex items-center gap-1 text-muted-foreground">
            Hit% &gt;
            <input type="number" min={0} max={100} step={5} value={Math.round(settings.hitRateThreshold * 100)} className={inputCls} data-testid="mtf-hit-threshold"
              onChange={(e) => set("hitRateThreshold", (parseFloat(e.target.value) || 0) / 100)} />
          </label></Hinted>
          <Hinted id="mtf-horizon"><label className="flex items-center gap-1 text-muted-foreground">
            Horizon
            <select value={settings.horizonLabel} onChange={(e) => set("horizonLabel", e.target.value)}
              className="bg-background border border-border rounded px-1 py-0.5 text-[11px]" data-testid="mtf-horizon">
              {horizonOptions.map((h) => <option key={h.label} value={h.label} title={`${h.bars} base bars forward`}>{h.label}</option>)}
            </select>
          </label></Hinted>
          <Hinted id="mtf-cooldown"><label className="flex items-center gap-1 text-muted-foreground">
            Cooldown
            <input type="number" min={0} step={1} value={settings.cooldownBars} className={inputCls} data-testid="mtf-cooldown"
              onChange={(e) => set("cooldownBars", Math.max(0, Math.round(parseFloat(e.target.value) || 0)))} />
          </label></Hinted>
          <label className="flex items-center gap-1 text-muted-foreground">
            As of
            <Hinted id="mtf-asof" span><DateInput className="h-6 w-28 text-[11px] px-1" value={asOf} onChange={(v) => setAsOf(v || "")} data-testid="mtf-asof" /></Hinted>
            {asOf && (<Hinted id="mtf-asof-clear"><button type="button" className="text-[10px] hover:text-foreground" onClick={() => setAsOf("")} data-testid="mtf-asof-clear">Latest</button></Hinted>)}
          </label>
          <Hinted id="mtf-deep-scan"><label className="flex items-center gap-1 text-muted-foreground">
            <input type="checkbox" checked={settings.deepScan} onChange={(e) => set("deepScan", e.target.checked)} data-testid="mtf-deep-scan" />
            Deep scan (3 legs)
          </label></Hinted>
          <Hinted id="mtf-run"><button
            type="button"
            onClick={scanning ? () => { cancelRef.current = true; } : handleRun}
            disabled={scanTargets.length === 0 || ((scope === "single" || scope === "pair") && !bundle)}
            data-testid="mtf-run"
            className={`inline-flex items-center gap-1 px-3 py-1 rounded text-[11px] font-bold border ${
              scanning ? "border-destructive/50 text-destructive" : "bg-primary text-primary-foreground border-primary hover:opacity-90 disabled:opacity-40"
            }`}
          >
            {scanning ? <><Loader2 className="w-3 h-3 animate-spin" /> Cancel</> : <><Play className="w-3 h-3" /> Run scan</>}
          </button></Hinted>
          <AlertMeButton
            screenId="mtf-setups"
            route="/mtf-setups"
            presetKey="reit-viz:mtf-setups:presets"
            defaultName={`MTF Setups · ${SCOPE_LABEL[scope]}${scanTargets.length === 1 ? ` · ${scanTargets[0].kind === "ticker" ? scanTargets[0].ticker : `${scanTargets[0].a}/${scanTargets[0].b}`}` : ""}`}
            getSpec={() => {
              if (scanTargets.length === 0) return { error: "Nothing in scope to scan." };
              if (asOf) return { error: "Clear the as-of date first — a nightly alert runs on each night's data." };
              return {
                spec: { targets: scanTargets, settings },
                summary: `Every night: re-run the MTF scan on ${scanTargets.length} symbol${scanTargets.length === 1 ? "" : "s"} and report names where qualified setups (hit rate ≥ ${Math.round(settings.hitRateThreshold * 100)}%) fire on the latest bar.`,
              };
            }}
            getConfig={serialize}
            testIdPrefix="mtf-alert"
          />

          {bundleLoading && <span className="text-[10px] text-muted-foreground">Loading {ambientLabel} data…</span>}
          {bundleErr && <span className="text-[11px] text-destructive">{bundleErr}</span>}
          {bundle && !bundle.hourly && (
            <span className="text-[10px] text-yellow-700 dark:text-yellow-500">No usable hourly data — Daily base only.</span>
          )}
          {scanTargets.length > 1 && (
            <span className="text-[10px] text-muted-foreground font-mono">
              {scanTargets.length} symbols
            </span>
          )}
          {metricSel && (
            <span className="text-[10px] text-amber-300" data-testid="mtf-metric-note">
              Conditions read {metricSel} (close-only, daily and up): {OHLC_FAMILIES.size} high / low families and the hourly base are off; returns are on price.
            </span>
          )}
          {settings.baseTf === "H" && scanTargets.length >= LARGE_RUN_NAMES && (
            <span className="text-[10px] text-yellow-700 dark:text-yellow-500" data-testid="mtf-hourly-note">Hourly base loads hourly bars for every symbol, which is slow on a run this size. Daily or Monthly base skips them.</span>
          )}
        </div>
        {scope === "universe" && (
          <div className="flex flex-col gap-1 text-[11px]" data-testid="mtf-universe-filters">
            <GroupScopeControl scope={group} dailySessions={false} />
            <div className="flex items-center gap-2 flex-wrap">
              <BasketScopeSelect scope={basketScope} className="h-6 w-[140px] text-[10px] font-mono" />
              <BasketPriceOnlyNote scope={basketScope} count={basketExtras.length} />
              <span className="text-[10px] text-muted-foreground font-mono">{universeTickers.length} tickers match</span>
            </div>
            {universePin.state && (
              <UniversePinBanner pin={universePin} liveTickers={liveUniverseTickers} available={universePoolTickers} testIdPrefix="mtf-pin" />
            )}
          </div>
        )}
        {scope === "list" && (
          <div className="flex items-center gap-1.5 flex-wrap text-[11px]" data-testid="mtf-list-picker">
            {listTickers.map((t) => (
              <span key={t} className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-card border border-border font-mono text-[10px]">
                {t}
                <Hinted id="mtf-list-remove"><button type="button" className="text-muted-foreground hover:text-destructive"
                  onClick={() => setListTickers((prev) => prev.filter((x) => x !== t))} data-testid={`mtf-list-remove-${t}`}>
                  ×
                </button></Hinted>
              </span>
            ))}
            <div className="min-w-[220px]">
              <UnifiedTickerPicker
                key={listTickers.length}
                tickers={workbookTickers}
                value=""
                onChange={(t) => {
                  const up = (t ?? "").toUpperCase();
                  if (up) setListTickers((prev) => (prev.includes(up) ? prev : [...prev, up]));
                }}
              />
            </div>
            {listTickers.length > 0 && (
              <Hinted id="mtf-list-clear"><button type="button" className="text-[10px] text-muted-foreground hover:text-foreground" onClick={() => setListTickers([])} data-testid="mtf-list-clear">
                clear
              </button></Hinted>
            )}
          </div>
        )}
        {scope === "combos" && (
          <div className="flex items-center gap-2 flex-wrap text-[11px]" data-testid="mtf-combo-picker">
            {combo.ui}
            <span className="text-[10px] text-muted-foreground font-mono">{combo.pairs.length} pairs</span>
          </div>
        )}
        {scanning && (
          <div className="flex items-center gap-2 text-[10px] text-muted-foreground" data-testid="mtf-progress">
            <div className="flex-1 h-1.5 bg-border rounded overflow-hidden max-w-[400px]">
              <div className="h-full bg-primary transition-all" style={{ width: progress.total > 0 ? `${(100 * progress.done) / progress.total}%` : "0%" }} />
            </div>
            <span className="font-mono">{progressLabel && `${progressLabel} · `}{progress.done}/{progress.total} combos</span>
          </div>
        )}
      </div>

      <div className="flex-1 overflow-auto">
        {/* Current Setup */}
        {bundle && (
          <div className="px-3 py-2 border-b border-border" data-testid="mtf-current-setup">
            <div className="flex items-center gap-3 flex-wrap mb-1.5">
              <Hinted id="mtf-grid-toggle"><button
                type="button"
                onClick={() => setGridOpen((v) => !v)}
                data-testid="mtf-grid-toggle"
                className="inline-flex items-center gap-1 text-[11px] font-bold uppercase tracking-wider text-muted-foreground hover:text-foreground"
              >
                {gridOpen ? <ChevronDown className="w-3 h-3" /> : <ChevronRight className="w-3 h-3" />}
                Current setup — {bundle.ticker}
              </button></Hinted>
              {!gridOpen && (
                <span className="text-[10px] text-muted-foreground">{MTF_CONDITIONS.length} conditions · click to expand</span>
              )}
              {scan && (
                <span className="inline-flex items-center gap-1.5 text-[11px]" data-testid="mtf-bias">
                  <span className="text-muted-foreground">Bias:</span>
                  <span className={`font-bold ${bias.label === "Long" ? "text-green-400" : bias.label === "Short" ? "text-red-400" : "text-yellow-700 dark:text-yellow-500"}`}>
                    {bias.label}
                  </span>
                  <span className="font-mono text-muted-foreground">({bias.score >= 0 ? "+" : ""}{bias.score.toFixed(2)} · {bias.longs}L / {bias.shorts}S active)</span>
                </span>
              )}
              <span className="text-[9px] text-muted-foreground ml-auto">
                H: last cached bar (≤20 min delay){bundle.lastWeeklyComplete ? "" : " · W: forming week (partial; backtests use completed weeks only)"}{bundle.lastMonthlyComplete ? "" : " · M: forming month (partial; backtests use completed months only)"}
              </span>
            </div>
            {gridOpen && (
            <div className="overflow-x-auto">
              <table className="text-[10px] font-mono border-collapse">
                <thead>
                  <tr className="text-muted-foreground">
                    <th className="text-left pr-4 py-0.5">Condition</th>
                    {(["H", "D", "W", "M"] as Timeframe[]).map((tf) => (
                      <th key={tf} className="text-center px-3 py-0.5">{TF_LABEL[tf]}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {liveGrid.map(({ def, cells }) => (
                    <tr key={def.id} className="border-t border-border/30">
                      <td className="pr-4 py-0.5 whitespace-nowrap">{def.label}</td>
                      {cells.map((cell, i) => (
                        <td key={i} className="text-center px-3 py-0.5">
                          {cell === null ? (
                            <span className="text-muted-foreground dark:text-muted-foreground/85">·</span>
                          ) : cell.on === null ? (
                            <span className="text-muted-foreground dark:text-muted-foreground/85">—</span>
                          ) : (
                            <span className={`inline-flex items-center gap-1 px-1 rounded ${cell.on ? "bg-primary/15 text-primary" : "text-muted-foreground"}`}>
                              {cell.on ? "ON" : "off"}
                              {cell.value && <span className="text-muted-foreground">{cell.value}</span>}
                            </span>
                          )}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            )}
          </div>
        )}

        {/* Results */}
        <div className="px-3 py-2">
          <div className="flex items-center gap-2 flex-wrap mb-1.5 text-[11px]">
            <span className="font-bold uppercase tracking-wider text-muted-foreground text-[11px]">Discovered setups</span>
            {scan && (
              <span className="text-[10px] text-muted-foreground font-mono">
                {scan.qualified.length} qualified of {scan.combosEvaluated} combos · {scan.baseBars} bars · {scan.spanYears.toFixed(1)}y
              </span>
            )}
            {scanNote && <span className="text-[10px] text-muted-foreground">{scanNote}</span>}
            {scan && (
              <Hinted id="mtf-only-active"><label className="flex items-center gap-1 text-[10px] text-muted-foreground">
                <input type="checkbox" checked={onlyActive} onChange={(e) => setOnlyActive(e.target.checked)} data-testid="mtf-only-active" />
                Active now only
              </label></Hinted>
            )}
          </div>
          <SkippedNames skipped={skipped} label="Skipped symbols" testId="mtf-skipped" />
          {!scan ? (
            <div className="text-sm text-muted-foreground py-6 text-center">Run a scan to discover the highest-hit-rate cross-timeframe setups.</div>
          ) : baseRows.length === 0 ? (
            <div className="text-sm text-muted-foreground py-6 text-center">
              {onlyActive ? "No qualified setups are active right now." : "Nothing qualified — loosen the thresholds."}
            </div>
          ) : (
            <>
            <ColumnFilterBar cf={cf} shown={visibleRows.length} total={baseRows.length} className="mb-1" />
            <TableWindow count={visibleRows.length} threshold={300} testId="mtf-results-window">{(w) => (
            <table className="w-full text-[11px] font-mono border-collapse" data-testid="mtf-results-table">
              <thead className="sticky top-0 bg-card z-20 [&_th]:bg-card">
                <tr className="text-muted-foreground text-[10px] border-b border-border">
                  <th className="text-left py-1 px-2" data-testid="mtf-col-symbol"><SortHeader label={mtfL.symbol} columnKey="symbol" sort={sort} hint={getHint("mtf-col-symbol")} hintId="mtf-col-symbol" filter={<ColumnFilterButton cf={cf} columnKey="symbol" rows={baseRows} />} /></th>
                  <th className="text-left py-1 px-2" data-testid="mtf-col-setup"><SortHeader label={mtfL.legs} columnKey="legs" sort={sort} hint={getHint("mtf-col-setup")} hintId="mtf-col-setup" filter={<ColumnFilterButton cf={cf} columnKey="legs" rows={baseRows} />} /></th>
                  <th className="text-left py-1 pr-2" data-testid="mtf-col-dir"><SortHeader label={mtfL.direction} columnKey="direction" sort={sort} hint={getHint("mtf-col-dir")} hintId="mtf-col-dir" filter={<ColumnFilterButton cf={cf} columnKey="direction" rows={baseRows} />} /></th>
                  <th className="text-right py-1 pr-2" data-testid="mtf-col-hit"><SortHeader label={mtfL.hitRate} columnKey="hitRate" sort={sort} filter={<ColumnFilterButton cf={cf} columnKey="hitRate" rows={baseRows} />} align="right" hint={getHint("mtf-col-hit")} hintId="mtf-col-hit" /></th>
                  <th className="text-right py-1 pr-2" data-testid="mtf-col-win"><SortHeader label={mtfL.winRate} columnKey="winRate" sort={sort} filter={<ColumnFilterButton cf={cf} columnKey="winRate" rows={baseRows} />} align="right" hint={getHint("mtf-col-win")} hintId="mtf-col-win" /></th>
                  <th className="text-right py-1 pr-2" data-testid="mtf-col-avg"><SortHeader label={mtfL.avgReturn} columnKey="avgReturn" sort={sort} hint={getHint("mtf-col-avg")} hintId="mtf-col-avg" filter={<ColumnFilterButton cf={cf} columnKey="avgReturn" rows={baseRows} />} align="right" /></th>
                  <th className="text-right py-1 pr-2" data-testid="mtf-col-t"><SortHeader label={mtfL.tStat} columnKey="tStat" sort={sort} hint={getHint("mtf-col-t")} hintId="mtf-col-t" filter={<ColumnFilterButton cf={cf} columnKey="tStat" rows={baseRows} />} align="right" /></th>
                  <th className="text-right py-1 pr-2" data-testid="mtf-col-n"><SortHeader label={mtfL.occurrences} columnKey="occurrences" sort={sort} hint={getHint("mtf-col-n")} hintId="mtf-col-n" filter={<ColumnFilterButton cf={cf} columnKey="occurrences" rows={baseRows} />} align="right" /></th>
                  <th className="text-right py-1 pr-2" data-testid="mtf-col-freq"><SortHeader label={mtfL.freqPerYear} columnKey="freqPerYear" sort={sort} hint={getHint("mtf-col-freq")} hintId="mtf-col-freq" filter={<ColumnFilterButton cf={cf} columnKey="freqPerYear" rows={baseRows} />} align="right" /></th>
                  <th className="text-right py-1 pr-2" data-testid="mtf-col-last"><SortHeader label={mtfL.lastFiredLabel} columnKey="lastFiredLabel" sort={sort} hint={getHint("mtf-col-last")} hintId="mtf-col-last" filter={<ColumnFilterButton cf={cf} columnKey="lastFiredLabel" rows={baseRows} />} align="right" /></th>
                  <th className="text-center py-1 pr-2" data-testid="mtf-col-now"><SortHeader label={mtfL.activeNow} columnKey="activeNow" sort={sort} filter={<ColumnFilterButton cf={cf} columnKey="activeNow" rows={baseRows} />} align="center" hint={getHint("mtf-col-now")} hintId="mtf-col-now" /></th>
                  <th className="text-right py-1 pr-2" />
                </tr>
              </thead>
              <tbody>
                {visibleRows.length === 0 && (
                  <tr><td colSpan={12} className="py-4 text-center text-muted-foreground text-[11px]">No rows match the column filters.</td></tr>
                )}
                <SpacerRow height={w.padTop} colSpan={12} />
                {visibleRows.slice(w.start, w.end).map((r) => {
                  const expanded = expandedKey === r.key;
                  return (
                    <Fragment key={r.key}>
                      <tr
                        className="border-b border-border/40 hover:bg-card/60 cursor-pointer"
                        onClick={() => setExpandedKey(expanded ? null : r.key)}
                        data-testid={`mtf-row-${r.key}`}
                      >
                        <td className="py-0.5 px-2 font-bold whitespace-nowrap">
                          {r.symbol}
                          <OpenInChartsButton ticker={r.symbol} source="MTF Setups" testId={`mtf-open-charts-${r.symbol}`} className="ml-1.5" />
                        </td>
                        <td className="py-0.5 px-2">
                          <span className="inline-flex items-center gap-1">
                            {expanded ? <ChevronDown className="w-3 h-3" /> : <ChevronRight className="w-3 h-3" />}
                            {r.legs.map((l) => l.label).join("  +  ")}
                          </span>
                        </td>
                        <td className={`py-0.5 pr-2 ${r.direction === "long" ? "text-green-400" : "text-red-400"}`}>{r.direction}</td>
                        <td className={`text-right py-0.5 pr-2 font-bold ${hitRateColorClass(r.hitRate)}`}>{formatHitRate(r.hitRate)}</td>
                        <td className={`text-right py-0.5 pr-2 ${hitRateColorClass(r.winRate)}`}>{formatHitRate(r.winRate)}</td>
                        <td className={`text-right py-0.5 pr-2 ${retColor(r.avgReturn)}`}>{fmtPct(r.avgReturn)}</td>
                        <td className="text-right py-0.5 pr-2">{Number.isFinite(r.tStat) ? r.tStat.toFixed(2) : "—"}</td>
                        <td className="text-right py-0.5 pr-2">{r.occurrences}</td>
                        <td className="text-right py-0.5 pr-2">{r.freqPerYear.toFixed(1)}</td>
                        <td className="text-right py-0.5 pr-2 whitespace-nowrap">{r.lastFiredLabel}</td>
                        <td className="text-center py-0.5 pr-2">
                          {r.activeNow ? (
                            <span className="inline-flex items-center gap-0.5 text-[10px] px-1.5 rounded bg-primary/15 text-primary border border-primary/40">
                              <Flame className="w-2.5 h-2.5" /> ON
                            </span>
                          ) : (
                            <span className="text-muted-foreground text-[10px]">—</span>
                          )}
                        </td>
                        <td className="text-right py-0.5 pr-2 whitespace-nowrap" onClick={(e) => e.stopPropagation()}>
                          <CreateAlertButton prefill={alertPrefillOf(r)} className="mr-1" testId={`mtf-create-alert-${r.key}`} />
                          <Hinted id="mtf-open-chart" hint={r.symbol.includes("/")
                              ? { does: "Open the A/B ratio pane on Charts with this setup's recent entries marked as vertical signal lines." }
                              : { does: "Open the name on Charts with this setup's recent entries marked as vertical signal lines.", note: "Hourly entries land as day markers." }}><button type="button" onClick={() => openOnChart(r)} className="text-muted-foreground hover:text-primary p-0.5" data-testid={`mtf-open-chart-${r.key}`}>
                            <LineChart className="w-3.5 h-3.5" />
                          </button></Hinted>
                        </td>
                      </tr>
                      {expanded && (
                        <tr className="border-b border-border/40 bg-card/40">
                          <td colSpan={12} className="py-1.5 px-8">
                            <table className="text-[10px] font-mono">
                              <thead>
                                <tr className="text-muted-foreground">
                                  <th className="text-left pr-4">Horizon</th>
                                  {r.rows.map((h) => <th key={h.horizon} className="text-right pr-4">{h.horizon}</th>)}
                                </tr>
                              </thead>
                              <tbody>
                                <tr>
                                  <td className="text-muted-foreground pr-4">{G.hitTarget()}</td>
                                  {r.rows.map((h) => <td key={h.horizon} className={`text-right pr-4 ${hitRateColorClass(h.hitRate)}`}>{formatHitRate(h.hitRate)}</td>)}
                                </tr>
                                <tr>
                                  <td className="text-muted-foreground pr-4">{G.rightSign()}</td>
                                  {r.rows.map((h) => <td key={h.horizon} className={`text-right pr-4 ${hitRateColorClass(h.winRate)}`}>{formatHitRate(h.winRate)}</td>)}
                                </tr>
                                <tr>
                                  <td className="text-muted-foreground pr-4">Avg return %</td>
                                  {r.rows.map((h) => <td key={h.horizon} className={`text-right pr-4 ${retColor(h.avgReturn)}`}>{fmtPct(h.avgReturn)}</td>)}
                                </tr>
                                <tr>
                                  <td className="text-muted-foreground pr-4">Entries</td>
                                  {r.rows.map((h) => <td key={h.horizon} className="text-right pr-4">{h.count}</td>)}
                                </tr>
                              </tbody>
                            </table>
                            <div className="text-[9px] text-muted-foreground mt-1">
                              Recent entries: {r.entryLabels.join(", ")}
                            </div>
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  );
                })}
                <SpacerRow height={w.padBottom} colSpan={12} />
              </tbody>
            </table>
            )}</TableWindow>
            </>
          )}
        </div>

        {/* Custom combo builder */}
        {bundle && (
          <div ref={customRef} className="px-3 py-2 border-t border-border" data-testid="mtf-custom">
            {testNote && (
              <div className="mb-1.5 text-[11px] text-foreground" data-testid="mtf-test-note">
                {testNote}{" "}
                <button type="button" className="text-muted-foreground hover:text-foreground" aria-label="Dismiss" onClick={() => setTestNote(null)}>×</button>
              </div>
            )}
            <div className="flex items-center gap-2 mb-1.5">
              <span className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">Test your own combo</span>
              <Hinted id="mtf-custom-base"><span className="text-[10px] font-mono px-1.5 py-0.5 rounded border border-border bg-background text-muted-foreground" data-testid="mtf-custom-base">
                Base: {TF_LABEL[effectiveBase]} bars
              </span></Hinted>
            </div>
            {bookmarks.length > 0 && (
              <div className="flex items-center gap-1.5 flex-wrap mb-1.5" data-testid="mtf-bookmarks">
                <span className="text-[10px] text-muted-foreground">Bookmarks:</span>
                {bookmarks.map((b, i) => (
                  <span key={`${b.symbol}|${b.name}|${i}`} className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-background border border-border text-[10px] font-mono">
                    <Hinted id="mtf-bookmark" hint={{ does: "Load this saved combo: switches to its symbol (and scope), fills the legs and direction, and evaluates once the data is in.", read: `${b.symbol} ${b.direction}: ${b.legKeys.join(" + ")}` }}><button type="button" className="hover:text-primary" onClick={() => applyBookmark(b)}
                      data-testid={`mtf-bookmark-${i}`}>
                      {b.name}
                    </button></Hinted>
                    <Hinted id="mtf-bookmark-del"><button type="button" className="text-muted-foreground hover:text-destructive"
                      onClick={() => persistBookmarks(bookmarks.filter((_, j) => j !== i))} data-testid={`mtf-bookmark-del-${i}`}>
                      ×
                    </button></Hinted>
                  </span>
                ))}
              </div>
            )}
            <div className="flex items-center gap-2 flex-wrap text-[11px]">
              {[0, 1, 2].map((i) => {
                const selTf = instances.find((inst) => inst.key === customLegs[i])?.tf;
                return (
                  <div key={i} className="inline-flex items-center gap-1">
                    {selTf && (
                      <span className={`text-[9px] font-mono uppercase px-1 py-0.5 rounded border ${TF_CHIP_CLASS[selTf]}`}
                        data-testid={`mtf-custom-leg-tf-${i}`}>
                        {TF_LABEL[selTf]}
                      </span>
                    )}
                    <Hinted id="mtf-custom-leg"><select
                      value={customLegs[i] ?? ""}
                      onChange={(e) => setCustomLegs((prev) => { const next = [...prev]; next[i] = e.target.value; return next; })}
                      className="bg-background border border-border rounded px-1 py-0.5 text-[11px] max-w-[240px]"
                      data-testid={`mtf-custom-leg-${i}`}
                    >
                      <option value="">{i < 1 ? "Condition 1…" : `Condition ${i + 1} (optional)…`}</option>
                      {(["H", "D", "W", "M"] as Timeframe[])
                        .filter((tf) => tf !== "H" || effectiveBase === "H")
                        .map((tf) => (
                          <optgroup key={tf} label={TF_LABEL[tf]}>
                            {instances.filter((inst) => inst.tf === tf).map((inst) => (
                              <option key={inst.key} value={inst.key}>{TF_LABEL[inst.tf]} · {inst.def.label}</option>
                            ))}
                          </optgroup>
                        ))}
                    </select></Hinted>
                  </div>
                );
              })}
              <div className="flex items-center rounded border border-border overflow-hidden">
                {(["long", "short"] as MtfDirection[]).map((d) => (
                  <Hinted key={d} id={`mtf-custom-dir-${d}`}><button type="button" onClick={() => setCustomDir(d)} data-testid={`mtf-custom-dir-${d}`}
                    className={`px-2 py-0.5 text-[10px] font-mono ${customDir === d ? (d === "long" ? "bg-green-500/20 text-green-800 dark:text-green-400" : "bg-red-500/20 text-red-800 dark:text-red-400") : "text-muted-foreground hover:text-foreground"}`}>
                    {d}
                  </button></Hinted>
                ))}
              </div>
              <Hinted id="mtf-custom-eval"><button type="button" onClick={evaluateCustom} data-testid="mtf-custom-eval"
                className="px-2.5 py-0.5 rounded text-[11px] font-bold border bg-primary text-primary-foreground border-primary hover:opacity-90">
                Evaluate
              </button></Hinted>
              <Hinted id="mtf-custom-save"><button type="button" onClick={saveCurrentCombo} data-testid="mtf-custom-save"
                disabled={customLegs.filter(Boolean).length < 1}
                className="px-2 py-0.5 rounded text-[11px] border border-border text-muted-foreground hover:text-foreground disabled:opacity-40">
                ★ Save
              </button></Hinted>
              {customErr && <span className="text-[11px] text-destructive">{customErr}</span>}
            </div>
            {customRow && (
              <div className="mt-2 text-[11px] font-mono" data-testid="mtf-custom-result">
                <div className="flex items-center gap-3 flex-wrap">
                  <span>{customRow.legs.map((l) => l.label).join(" + ")}</span>
                  <span className={customRow.direction === "long" ? "text-green-400" : "text-red-400"}>{customRow.direction}</span>
                  {customRow.activeNow && <span className="text-primary text-[10px] px-1.5 rounded bg-primary/15 border border-primary/40">ON now</span>}
                  <CreateAlertButton prefill={alertPrefillOf(customRow)} testId="mtf-custom-create-alert" />
                </div>
                <table className="text-[10px] mt-1">
                  <thead>
                    <tr className="text-muted-foreground">
                      <th className="text-left pr-4">Horizon</th>
                      {customRow.rows.map((h) => <th key={h.horizon} className="text-right pr-4">{h.horizon}</th>)}
                    </tr>
                  </thead>
                  <tbody>
                    <tr>
                      <td className="text-muted-foreground pr-4">Hit% / Win%</td>
                      {customRow.rows.map((h) => (
                        <td key={h.horizon} className="text-right pr-4">
                          <span className={hitRateColorClass(h.hitRate)}>{formatHitRate(h.hitRate)}</span>
                          <span className="text-muted-foreground"> / </span>
                          <span className={hitRateColorClass(h.winRate)}>{formatHitRate(h.winRate)}</span>
                        </td>
                      ))}
                    </tr>
                    <tr>
                      <td className="text-muted-foreground pr-4">Avg (N)</td>
                      {customRow.rows.map((h) => (
                        <td key={h.horizon} className={`text-right pr-4 ${retColor(h.avgReturn)}`}>{fmtPct(h.avgReturn)} ({h.count})</td>
                      ))}
                    </tr>
                  </tbody>
                </table>
                {customSpark.cum.length >= 2 && (() => {
                  const pts = customSpark.cum;
                  const w = 220, h = 44, pad = 2;
                  const lo = Math.min(0, ...pts);
                  const hi = Math.max(0, ...pts);
                  const span = hi - lo || 1;
                  const x = (i: number) => pad + (i / (pts.length - 1)) * (w - 2 * pad);
                  const y = (v: number) => pad + (1 - (v - lo) / span) * (h - 2 * pad);
                  const poly = pts.map((v, i) => `${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(" ");
                  const last = pts[pts.length - 1];
                  return (
                    <div className="flex items-center gap-2 mt-1.5" data-testid="mtf-custom-spark">
                      <svg width={w} height={h} className="border border-border/40 rounded bg-card/40">
                        <line x1={pad} x2={w - pad} y1={y(0)} y2={y(0)} className="stroke-border" strokeDasharray="2 2" />
                        <polyline points={poly} fill="none" strokeWidth={1.5}
                          className={last >= 0 ? "stroke-green-400" : "stroke-red-400"} />
                      </svg>
                      <span className="text-[9px] text-muted-foreground">
                        Cumulative {customSpark.label} return, entry by entry:{" "}
                        <span className={retColor(last)}>{fmtPct(last)}</span> over {pts.length} trades (simple sum, no compounding/overlap handling)
                      </span>
                    </div>
                  );
                })()}
                <div className="text-[9px] text-muted-foreground mt-1">Recent entries: {customRow.entryLabels.join(", ")}</div>
              </div>
            )}
          </div>
        )}

        {/* Caveats */}
        <div className="px-3 py-2 text-[9px] text-muted-foreground border-t border-border">
          Hourly bars: Yahoo 60m caps at ≤729 days, but the server stores every bar it has ever fetched, so hourly history accumulates
          over time (and goes back years immediately when an FMP key is configured server-side). Raw unadjusted closes (small return bias
          across ex-dividend dates), regular session only, up to ~20 min stale. Higher-timeframe conditions use only completed daily/weekly/monthly
          bars — no lookahead. Some symbols (esp. non-US) have thin hourly data and fall back to Daily base. Pair scopes scan the A/B ratio;
          per-bar ratio highs/lows are approximations (only stochastic-family conditions read them).
        </div>
      </div>
    </div>
  );
}
