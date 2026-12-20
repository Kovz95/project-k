// Gap Analysis (/gap-analysis; /gap-fill opens its Open gaps tab) —
// docs/gap-analysis-plan.md. Every gap over time, how many filled and how fast,
// by size (thresholds) and by the technical state before the gap; hourly /
// daily / weekly / monthly; single names, the universe (workbook, basket or a
// Global group), typed pairs, pair combos, and basket/group → all pairs.
//
// Engine: lib/gapAnalysis (detection + aggregation, run in workers/
// gapAnalysis.worker.ts). Bars: lib/gapBars. Views: components/gapAnalysis/GapViews.
// The Open gaps tab is the Gap Fill screener (pages/GapFillScreener, embedded).

import { formatMoment, formatResearchBar } from "@/lib/timeFormat";
import { currentTimeView, useTimeView } from "@/lib/timeZone";
import { GlobalPickButton } from "@/components/GlobalTickerPicker";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Loader2 } from "lucide-react";
import { fetchWorkbookTickers, type TickerMeta } from "@/lib/fetchWorkbookTickers";
import { useWorkspaceTab } from "@/lib/workspaceContext";
import { usePersistedState } from "@/lib/persistedState";
import { useRunResultsState } from "@/lib/runResultsState";
import { useUniverse } from "@/lib/universeContext";
import { useGroupScope } from "@/lib/useGroupScope";
import { inSelection, LARGE_RUN_NAMES, type ScopeRow } from "@/lib/groupScope";
import { GroupScopeControl } from "@/components/GroupScopeControl";
import { useBasketScope, BasketScopeSelect, BasketPriceOnlyNote } from "@/components/BasketScopeSelect";
import { useBasketOutsiders } from "@/lib/basketMembers";
import { usePairComboPicker } from "@/lib/usePairComboPicker";
import { forEachBounded, RUN_LANES, scopeTargets } from "@/lib/boundedRun";
import { createSweepPool, type SweepPool } from "@/lib/sweepPool";
import { DATE_PRESETS, getDateRangeFromPreset, dateRangeAsOf } from "@/lib/datePresets";
import DateInput from "@/components/DateInput";
import { PagePresets } from "@/components/PagePresets";
import { useUniversePin } from "@/lib/universePin";
import { UniversePinBanner } from "@/components/UniversePinBanner";
import { SkippedNames } from "@/components/SkippedNames";
import { Hinted } from "@/components/Hinted";
import { sendConfigToCharts } from "@/lib/chartIndicatorHandoff";
import {
  detectGaps, benchGapDirs, GAP_HORIZONS, BAR_UNIT, DEFAULT_PCT_EDGES, DEFAULT_ATR_EDGES, GAP_CONDITIONS,
  type GapEvent, type GapFreq, type GapType, type GapSizeUnit, type GapOpts, type NameMeta,
} from "@/lib/gapAnalysis";
import { loadGapBars, parsePair, type PairFill } from "@/lib/gapBars";
import { SummaryView, ThresholdsView, TimeToFillView, ConditionsView, GapLogView, ByNameView } from "@/components/gapAnalysis/GapViews";
import GapFillScreener from "@/pages/GapFillScreener";
import "@/lib/hints/gapAnalysis"; // registers the page's control hints

type Scope = "single" | "universe" | "pairs" | "combos";
type Tab = "summary" | "thresholds" | "ttf" | "conditions" | "log" | "names" | "open";

const TABS: Array<{ key: Tab; label: string }> = [
  { key: "summary", label: "Summary" },
  { key: "thresholds", label: "Thresholds" },
  { key: "ttf", label: "Time to fill" },
  { key: "conditions", label: "Conditions" },
  { key: "log", label: "Gap log" },
  { key: "names", label: "By name" },
  { key: "open", label: "Open gaps" },
];
const SCOPES: Array<{ key: Scope; label: string }> = [
  { key: "single", label: "Single" },
  { key: "universe", label: "Universe" },
  { key: "pairs", label: "Pairs" },
  { key: "combos", label: "Pair combos" },
];
const FREQS: Array<{ key: GapFreq; label: string }> = [
  { key: "hourly", label: "1H" }, { key: "daily", label: "D" }, { key: "weekly", label: "W" }, { key: "monthly", label: "M" },
];
const RANGE_PRESETS = [...DATE_PRESETS.filter((p) => p.days >= 252), { label: "All", key: "all", days: 0 }];

/** Gap events kept in memory per run (roughly 60 MB); past it the run stops collecting. */
const MAX_EVENTS = 150_000;
/** Events kept in the reload copy. */
const MAX_PERSIST_EVENTS = 20_000;

interface Settings {
  scope: Scope;
  single: string;
  pairsText: string;
  freq: GapFreq;
  type: GapType;
  minPct: number;
  minAtr: number;
  datePreset: string;
  asOf: string;
  hourlyMode: "session" | "every";
  pairFill: PairFill;
  includeExDiv: boolean;
  bench: string;
}
interface ViewSettings {
  dir: "both" | "up" | "down";
  earnings: "all" | "only" | "exclude";
  unit: GapSizeUnit;
  pctEdges: string;
  atrEdges: string;
  hIdx: number;
  splitDir: boolean;
  bySize: boolean;
}
interface RunInfo { freq: GapFreq; type: GapType; hourlyMode: "session" | "every"; label: string; at: string; truncated: boolean; names: number }

const DEFAULT_SETTINGS: Settings = {
  scope: "single", single: "O", pairsText: "", freq: "daily", type: "open", minPct: 0.5, minAtr: 0,
  datePreset: "5y", asOf: "", hourlyMode: "session", pairFill: "close", includeExDiv: false, bench: "SPY",
};
const DEFAULT_VIEW: ViewSettings = {
  dir: "both", earnings: "all", unit: "pct", pctEdges: DEFAULT_PCT_EDGES.join(", "), atrEdges: DEFAULT_ATR_EDGES.join(", "), hIdx: 2, splitDir: true, bySize: false,
};

function parsePairs(text: string): string[] {
  const out: string[] = [];
  for (const tok of text.toUpperCase().split(/[\s,;]+/)) {
    const p = tok ? parsePair(tok) : null;
    if (p && !out.includes(`${p.a}/${p.b}`)) out.push(`${p.a}/${p.b}`);
  }
  return out;
}
const parseEdges = (s: string) => s.split(/[\s,;]+/).map(Number).filter((x) => Number.isFinite(x) && x > 0);
const slimEvents = (rows: GapEvent[]) => (rows.length <= MAX_PERSIST_EVENTS ? rows : []);
const isoDay = (d: Date) => d.toISOString().slice(0, 10);

export default function GapAnalysis({ initialTab }: { initialTab?: Tab } = {}) {
  const tv = useTimeView();
  const [settings, setSettings] = usePersistedState<Settings>("reit-viz:gap-analysis:settings", DEFAULT_SETTINGS);
  const s: Settings = { ...DEFAULT_SETTINGS, ...settings };
  const set = <K extends keyof Settings>(k: K, v: Settings[K]) => setSettings((p) => ({ ...DEFAULT_SETTINGS, ...p, [k]: v }));
  const [view, setView] = usePersistedState<ViewSettings>("reit-viz:gap-analysis:view", DEFAULT_VIEW);
  const v: ViewSettings = { ...DEFAULT_VIEW, ...view };
  const setV = <K extends keyof ViewSettings>(k: K, val: ViewSettings[K]) => setView((p) => ({ ...DEFAULT_VIEW, ...p, [k]: val }));
  const [savedTab, setSavedTab] = usePersistedState<Tab>("reit-viz:gap-analysis:tab", "summary");
  const [tab, setTabState] = useState<Tab>(initialTab ?? savedTab);
  const setTab = (t: Tab) => { setTabState(t); setSavedTab(t); };
  useEffect(() => { if (initialTab) setTabState(initialTab); }, [initialTab]);

  // ── Universe scope (same stack as MA Slope / Gap Fill) ──
  const { universeTickers } = useUniverse();
  const [workbook, setWorkbook] = useState<TickerMeta[]>([]);
  useEffect(() => { fetchWorkbookTickers().then(setWorkbook).catch(() => {}); }, []);
  const universeNarrowed = useMemo(() => (universeTickers ? workbook.filter((t) => universeTickers.has(t.ticker)) : workbook), [workbook, universeTickers]);
  const group = useGroupScope(universeNarrowed as ScopeRow[], "gap-analysis");
  const basketScope = useBasketScope("reit-viz:basket-scope:gap-analysis");
  const basketOutside = useBasketOutsiders(basketScope.members, workbook, group.pool);
  const basketExtras = useMemo(() => inSelection(basketOutside, group.selection), [basketOutside, group.selection]);
  const [search, setSearch] = useState("");
  const liveUniverse = useMemo(
    () => scopeTargets(group.rowsWithBasket(!!basketScope.members), { inScope: basketScope.inScope, manual: group.manual, search, extras: basketExtras }),
    [group.members, group.rowsWithBasket, group.manual, search, basketScope.inScope, basketScope.members, basketExtras],
  );
  // A template's exact saved list replaces the live definition (lib/universePin); pool = every row the scope could reach.
  const universePin = useUniversePin();
  const poolTargets = useMemo(
    () => scopeTargets([...group.pool, ...basketOutside, ...(workbook as ScopeRow[])], { inScope: () => true, manual: new Set() }),
    [group.pool, basketOutside, workbook],
  );
  const universe = useMemo(
    () => (universePin.exact ? universePin.pick(poolTargets, (t) => t.ticker) : liveUniverse),
    [universePin.exact, universePin.pick, poolTargets, liveUniverse],
  );
  const liveUniverseTickers = useMemo(() => liveUniverse.map((t) => t.ticker), [liveUniverse]);
  const poolTickers = useMemo(() => poolTargets.map((t) => t.ticker), [poolTargets]);
  const combo = usePairComboPicker(workbook, s.scope === "combos", "gap-analysis");
  const nameOf = useMemo(() => new Map(workbook.map((t) => [t.ticker.toUpperCase(), t.name])), [workbook]);

  const targets = useMemo<Array<{ ticker: string; name: string }>>(() => {
    switch (s.scope) {
      case "single": {
        const t = s.single.trim().toUpperCase();
        if (!t) return [];
        const p = parsePair(t);
        if (t.includes("/")) return p ? [{ ticker: `${p.a}/${p.b}`, name: `${p.a} ÷ ${p.b}` }] : [];
        return [{ ticker: t, name: nameOf.get(t) ?? t }];
      }
      case "universe": return universe;
      case "pairs": return parsePairs(s.pairsText).map((t) => ({ ticker: t, name: t.replace("/", " ÷ ") }));
      case "combos": return combo.pairs.map((p) => ({ ticker: `${p.a}/${p.b}`, name: `${p.a} ÷ ${p.b}` }));
    }
  }, [s.scope, s.single, s.pairsText, universe, combo.pairs, nameOf]);
  const hasPairs = targets.some((t) => t.ticker.includes("/"));

  // Basket / group → all pairs: the list becomes the combo leg set (32-leg cap).
  const makePairs = () => {
    const legs = universe.map((t) => t.ticker.toUpperCase()).slice(0, 32);
    if (legs.length < 2) return;
    combo.clearPairs();
    combo.addLegs(legs);
    set("scope", "combos");
  };

  // ── Run state ──
  const { results: events, setResults: setEvents, persistResults: persistEvents } = useRunResultsState<GapEvent>("reit-viz:gap-analysis:events", slimEvents);
  const { results: metas, setResults: setMetas, persistResults: persistMetas } = useRunResultsState<NameMeta>("reit-viz:gap-analysis:metas", (r) => r);
  const [runInfo, setRunInfo] = usePersistedState<RunInfo | null>("reit-viz:gap-analysis:run", null);
  const [skipped, setSkipped] = useState<Array<{ ticker: string; reason: string }>>([]);
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState<[number, number]>([0, 0]);
  const [runError, setRunError] = useState<string | null>(null);
  const cancelRef = useRef(false);
  const poolRef = useRef<SweepPool | null>(null);

  const run = useCallback(async () => {
    if (running || !targets.length) return;
    if (s.freq === "hourly" && targets.length >= LARGE_RUN_NAMES
      && !window.confirm(`Hourly gaps for ${targets.length} names loads ${targets.length} intraday histories. Continue?`)) return;
    cancelRef.current = false;
    setRunning(true);
    setRunError(null);
    setSkipped([]);
    setEvents([]);
    setMetas([]);
    setProgress([0, targets.length]);
    const collected: GapEvent[] = [];
    const metaOut: NameMeta[] = [];
    const skip: Array<{ ticker: string; reason: string }> = [];
    let truncated = false;
    const pool = createSweepPool(() => new Worker(new URL("../workers/gapAnalysis.worker.ts", import.meta.url), { type: "module" }));
    poolRef.current = pool;
    try {
      const fromDate = s.datePreset === "all" ? undefined : isoDay(dateRangeAsOf(getDateRangeFromPreset(s.datePreset), s.asOf || undefined).start);
      let bench: Record<string, number> | undefined;
      const benchSym = s.bench.trim().toUpperCase();
      if (benchSym) {
        const b = await loadGapBars(benchSym, s.freq, { asOf: s.asOf || undefined, pairFill: s.pairFill });
        if ("bars" in b) bench = benchGapDirs(b.bars, s.type);
      }
      const opts: GapOpts = {
        type: s.type, minPct: s.minPct, minAtr: s.minAtr, hourlyMode: s.hourlyMode, includeExDiv: s.includeExDiv,
        horizons: GAP_HORIZONS[s.freq], fromDate, bench,
      };
      let done = 0;
      await forEachBounded(targets, async (item) => {
        try {
          const r = await loadGapBars(item.ticker, s.freq, { asOf: s.asOf || undefined, pairFill: s.pairFill });
          if ("skip" in r) { skip.push({ ticker: item.ticker, reason: r.skip }); return; }
          const sym = r.meta.sym;
          const evs = (await pool.run<GapEvent[]>({ type: "detect", sym, bars: r.bars, opts }, async () => detectGaps(sym, r.bars, opts))) ?? [];
          metaOut.push({ ...r.meta, name: item.name || sym });
          if (collected.length + evs.length > MAX_EVENTS) { truncated = true; cancelRef.current = true; return; }
          for (const e of evs) collected.push(e);
        } catch (err: any) {
          skip.push({ ticker: item.ticker, reason: err?.message || "error" });
        } finally {
          setProgress([++done, targets.length]);
        }
      }, { lanes: Math.max(RUN_LANES, pool.size), isCancelled: () => cancelRef.current });
    } catch (err: any) {
      setRunError(err?.message || String(err));
    } finally {
      pool.terminate();
      poolRef.current = null;
      metaOut.sort((a, b) => a.sym.localeCompare(b.sym));
      setEvents(collected);
      setMetas(metaOut);
      persistEvents(collected);
      persistMetas(metaOut);
      setSkipped(skip);
      const label = s.scope === "single" ? (targets[0]?.ticker ?? "") : `${targets.length} ${s.scope === "universe" ? "names" : "pairs"}`;
      setRunInfo({ freq: s.freq, type: s.type, hourlyMode: s.hourlyMode, label, at: new Date().toISOString(), truncated, names: metaOut.length });
      setRunning(false);
    }
  }, [running, targets, s, setEvents, setMetas, persistEvents, persistMetas, setRunInfo]);
  useEffect(() => () => { cancelRef.current = true; }, []);

  // ── Post-run filters (no rerun) ──
  const [cond, setCond] = useState<{ key: string; bucket: string; label: string } | null>(null);
  const [symFilter, setSymFilter] = useState<string | null>(null);
  const freq = runInfo?.freq ?? s.freq;
  const horizons = GAP_HORIZONS[freq];
  const hIdx = Math.min(Math.max(0, v.hIdx), horizons.length - 1);
  const filtered = useMemo(() => {
    const def = cond ? GAP_CONDITIONS.find((c) => c.key === cond.key) : null;
    return events.filter((e) => {
      if (v.dir !== "both" && e.dir !== v.dir) return false;
      if (v.earnings === "only" && !e.earnings) return false;
      if (v.earnings === "exclude" && e.earnings) return false;
      if (symFilter && e.sym !== symFilter) return false;
      if (def && def.bucket(e) !== cond!.bucket) return false;
      return true;
    });
  }, [events, v.dir, v.earnings, symFilter, cond]);
  const edges = useMemo(() => parseEdges(v.unit === "pct" ? v.pctEdges : v.atrEdges), [v.unit, v.pctEdges, v.atrEdges]);
  const filteredMetas = useMemo(() => (symFilter ? metas.filter((m) => m.sym === symFilter) : metas), [metas, symFilter]);

  // ── Charts hand-off: gap markers (+ the gap zone for single names, daily-scale price levels) ──
  const toCharts = useCallback((rows: GapEvent[]) => {
    if (!rows.length) return;
    const sym = rows[0].sym;
    const pair = parsePair(sym);
    if (!pair && freq !== "hourly") {
      try {
        for (const key of ["reit-viz-srlevel-seeds-v1", "reit-viz-srlevel-persistent-v1"]) {
          let store: Record<string, any[]> = {};
          try { store = JSON.parse(localStorage.getItem(key) || "{}"); } catch { store = {}; }
          const list = Array.isArray(store[sym]) ? store[sym] : [];
          for (const e of rows) list.push({
            type: "gapzone", price: e.fillLevel, price2: e.edge, direction: e.dir, gapDate: e.date,
            maType: null, maPeriod: null, fibLevel: null, touchCount: 0, bounceReverseRate: 0, holdRate: 0,
            compositeScore: Math.min(1, e.sizePct / 10), futureBars: 60, createdAt: Date.now(),
          });
          store[sym] = list;
          localStorage.setItem(key, JSON.stringify(store));
        }
      } catch { /* storage full: markers still go */ }
    }
    sendConfigToCharts({
      ticker: sym,
      label: `Gap ${rows[0].dir} ${rows[0].sizePct.toFixed(2)}% · ${formatResearchBar(rows[0].key, currentTimeView())}${rows[0].fillKey ? ` → filled ${formatResearchBar(rows[0].fillKey, currentTimeView())}` : " (open)"}`,
      source: "research:gapanalysis",
      indicators: [],
      signals: rows.map((e) => ({ date: e.date, direction: e.dir, type: "gap", label: `${e.dir === "up" ? "▲" : "▼"} gap ${e.sizePct.toFixed(1)}%` })),
    });
  }, [freq]);

  // ── Persistence: workspace + presets ──
  const capture = useCallback(() => ({
    settings: s, view: v, groupScope: group.serialize(), combo: combo.serialize(), basketId: basketScope.basketId, search,
    universePin: universePin.serialize(),
  }), [s, v, group.serialize, combo.serialize, basketScope.basketId, search, universePin.serialize]);
  const apply = useCallback((c: any) => {
    if (!c || typeof c !== "object") return;
    if (c.settings && typeof c.settings === "object") setSettings({ ...DEFAULT_SETTINGS, ...c.settings });
    if (c.view && typeof c.view === "object") setView({ ...DEFAULT_VIEW, ...c.view });
    if (c.groupScope) group.hydrate(c.groupScope);
    if (c.combo) combo.hydrate(c.combo);
    if (typeof c.basketId === "string") basketScope.setBasketId(c.basketId);
    if (typeof c.search === "string") setSearch(c.search);
    if ("universePin" in c) universePin.hydrate(c.universePin);
  }, [setSettings, setView, group.hydrate, combo.hydrate, basketScope.setBasketId, universePin.hydrate]);
  useWorkspaceTab("gap-analysis", capture, apply);

  const inputCls = "text-[11px] font-mono bg-background border border-border rounded px-2 py-1 text-foreground";
  const seg = (on: boolean) => `text-[11px] px-2 py-1 rounded border ${on ? "bg-primary text-primary-foreground border-primary" : "bg-background text-muted-foreground border-border hover:text-foreground"}`;
  const label = "text-[9px] uppercase text-muted-foreground tracking-wider";
  const stale = runInfo && (runInfo.freq !== s.freq || runInfo.type !== s.type);

  return (
    <div className="h-full overflow-y-auto" data-testid="gap-analysis-page">
      <div className="p-3 text-xs font-mono space-y-3">
        <div className="flex items-start justify-between gap-2">
          <div>
            <h1 className="text-base font-bold">Gap Analysis</h1>
            <p className="text-[10px] text-muted-foreground max-w-4xl">
              Every price gap in the range, whether and how fast it filled, by gap size and by where the indicators stood before the gap.
              Open gap = open beyond the prior close (fills on a trade back to that close); full gap = the bar's whole range clears the prior bar's.
              Fill rates within N bars only count gaps at least N bars old.
            </p>
          </div>
          {tab !== "open" && (
            <PagePresets storageKey="reit-viz:gap-analysis:presets" capture={capture} apply={apply} testIdPrefix="gapan-presets"
              universe={() => (s.scope === "universe" ? universe.map((t) => t.ticker) : [])} pin={universePin} />
          )}
        </div>

        {/* Tabs */}
        <div className="flex items-center gap-0.5 border-b border-border">
          {TABS.map((t) => (
            <button key={t.key} onClick={() => setTab(t.key)} data-testid={`gapan-tab-${t.key}`}
              className={`px-3 py-1 text-[11px] border-b-2 -mb-px ${tab === t.key ? "border-primary text-foreground font-bold" : "border-transparent text-muted-foreground hover:text-foreground"}`}>
              {t.label}
            </button>
          ))}
        </div>

        {tab === "open" ? (
          <div>
            <p className="text-[10px] text-muted-foreground mb-2">
              Still-open daily full gaps across the scope, with each gap's historical fill odds: the same name's past gaps of the same direction and size bucket,
              filled within 20 bars. This tab has its own scope and nightly alert.
            </p>
            <GapFillScreener embedded />
          </div>
        ) : (<>
          {/* Scope */}
          <div className="border border-border rounded p-2 space-y-2 bg-card/30">
            <div className="flex items-center gap-1.5 flex-wrap">
              <span className={label}>Scope</span>
              {SCOPES.map((x) => (
                <Hinted key={x.key} id={`gapan-scope-${x.key}`}>
                  <button className={seg(s.scope === x.key)} onClick={() => set("scope", x.key)} data-testid={`gapan-scope-${x.key}`}>{x.label}</button>
                </Hinted>
              ))}
            </div>
            {s.scope === "single" && (
              <div className="flex items-center gap-1.5">
                <Hinted id="gapan-single">
                  <input value={s.single} onChange={(e) => set("single", e.target.value.toUpperCase())} onKeyDown={(e) => { if (e.key === "Enter") run(); }}
                    placeholder="Ticker or A/B pair" className={`${inputCls} w-44`} data-testid="gapan-single" />
                </Hinted>
                <GlobalPickButton testId="gapan-single-global" onPick={(sym) => set("single", sym)} />
                <span className="text-[10px] text-muted-foreground">Any symbol FMP has prices for; type A/B for a pair ratio.</span>
              </div>
            )}
            {s.scope === "universe" && (<>
              <GroupScopeControl scope={group} dailySessions={false} />
              <div className="flex items-center gap-1.5 flex-wrap">
                <Hinted id="gapan-search"><input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search ticker or name" className={`${inputCls} w-44`} data-testid="gapan-search" /></Hinted>
                <BasketScopeSelect scope={basketScope} />
                <BasketPriceOnlyNote scope={basketScope} count={basketExtras.length} />
                <Hinted id="gapan-make-pairs">
                  <button onClick={makePairs} disabled={universe.length < 2} className="text-[11px] px-2 py-1 rounded border border-border hover:bg-card disabled:opacity-40" data-testid="gapan-make-pairs">
                    Make pairs from this list{universe.length > 32 ? " (first 32)" : ""}
                  </button>
                </Hinted>
                <span className="text-[10px] text-muted-foreground" data-testid="gapan-universe-count">{universe.length} names</span>
              </div>
            </>)}
            {s.scope === "pairs" && (
              <Hinted id="gapan-pairs-text">
                <textarea value={s.pairsText} onChange={(e) => set("pairsText", e.target.value)} rows={2} placeholder="O/NNN, PLD/REXR, SPG/MAC …"
                  className={`${inputCls} w-full max-w-xl`} data-testid="gapan-pairs-text" />
              </Hinted>
            )}
            {s.scope === "combos" && combo.ui}
          </div>

          {/* Detection settings (need a rerun) */}
          <div className="flex flex-wrap items-end gap-3 border border-border rounded p-2 bg-card/40">
            <div className="flex flex-col">
              <span className={label}>Bars</span>
              <div className="flex gap-0.5 mt-0.5">
                {FREQS.map((f) => (
                  <Hinted key={f.key} id={`gapan-freq-${f.key}`}><button className={seg(s.freq === f.key)} onClick={() => set("freq", f.key)} data-testid={`gapan-freq-${f.key}`}>{f.label}</button></Hinted>
                ))}
              </div>
            </div>
            <div className="flex flex-col">
              <span className={label}>Gap type</span>
              <div className="flex gap-0.5 mt-0.5">
                <Hinted id="gapan-type-open"><button className={seg(s.type === "open")} onClick={() => set("type", "open")} data-testid="gapan-type-open">Open vs prior close</button></Hinted>
                <Hinted id="gapan-type-full"><button className={seg(s.type === "full")} onClick={() => set("type", "full")} data-testid="gapan-type-full">Full (range)</button></Hinted>
              </div>
            </div>
            {s.freq === "hourly" && (
              <div className="flex flex-col">
                <span className={label}>Hourly gaps</span>
                <div className="flex gap-0.5 mt-0.5">
                  <Hinted id="gapan-hourly-session"><button className={seg(s.hourlyMode === "session")} onClick={() => set("hourlyMode", "session")} data-testid="gapan-hourly-session">Session opens</button></Hinted>
                  <Hinted id="gapan-hourly-every"><button className={seg(s.hourlyMode === "every")} onClick={() => set("hourlyMode", "every")} data-testid="gapan-hourly-every">Every bar</button></Hinted>
                </div>
              </div>
            )}
            <div className="flex flex-col">
              <span className={label}>Min gap %</span>
              <Hinted id="gapan-min-pct">
                <input type="number" min={0} step={0.1} value={s.minPct} onChange={(e) => { const x = parseFloat(e.target.value); if (Number.isFinite(x) && x >= 0) set("minPct", x); }}
                  className={`${inputCls} mt-0.5 w-20`} data-testid="gapan-min-pct" />
              </Hinted>
            </div>
            <div className="flex flex-col">
              <span className={label}>Min ×ATR</span>
              <Hinted id="gapan-min-atr">
                <input type="number" min={0} step={0.1} value={s.minAtr} onChange={(e) => { const x = parseFloat(e.target.value); if (Number.isFinite(x) && x >= 0) set("minAtr", x); }}
                  className={`${inputCls} mt-0.5 w-20`} data-testid="gapan-min-atr" />
              </Hinted>
            </div>
            <div className="flex flex-col">
              <span className={label}>Gaps since</span>
              <Hinted id="gapan-range">
                <select value={s.datePreset} onChange={(e) => set("datePreset", e.target.value)} className={`${inputCls} mt-0.5`} data-testid="gapan-range">
                  {RANGE_PRESETS.map((p) => <option key={p.key} value={p.key}>{p.label}</option>)}
                </select>
              </Hinted>
            </div>
            <div className="flex flex-col">
              <span className={label}>As of</span>
              <div className="flex items-center gap-1 mt-0.5">
                <Hinted id="gapan-asof" span><DateInput className="h-7 text-[11px] px-1.5 w-28" value={s.asOf} onChange={(x) => set("asOf", x || "")} data-testid="gapan-asof" /></Hinted>
                {s.asOf && <button type="button" className="text-[10px] text-muted-foreground hover:text-foreground" onClick={() => set("asOf", "")} data-testid="gapan-asof-clear">Latest</button>}
              </div>
            </div>
            {(hasPairs || s.scope === "pairs" || s.scope === "combos") && (
              <div className="flex flex-col">
                <span className={label}>Pair fill</span>
                <div className="flex gap-0.5 mt-0.5">
                  <Hinted id="gapan-pairfill-close"><button className={seg(s.pairFill === "close")} onClick={() => set("pairFill", "close")} data-testid="gapan-pairfill-close">Ratio open/close</button></Hinted>
                  <Hinted id="gapan-pairfill-bound"><button className={seg(s.pairFill === "bound")} onClick={() => set("pairFill", "bound")} data-testid="gapan-pairfill-bound">Intrabar bound</button></Hinted>
                </div>
              </div>
            )}
            {s.freq === "hourly" && (
              <Hinted id="gapan-exdiv">
                <label className="flex items-center gap-1.5 text-[11px] pb-1 cursor-pointer">
                  <input type="checkbox" checked={s.includeExDiv} onChange={(e) => set("includeExDiv", e.target.checked)} data-testid="gapan-exdiv" />
                  Include ex-div gaps
                </label>
              </Hinted>
            )}
            <div className="flex flex-col">
              <span className={label}>Benchmark</span>
              <div className="flex items-center gap-1 mt-0.5">
                <Hinted id="gapan-bench">
                  <input value={s.bench} onChange={(e) => set("bench", e.target.value.toUpperCase())} placeholder="none" className={`${inputCls} w-16`} data-testid="gapan-bench" />
                </Hinted>
                <GlobalPickButton testId="gapan-bench-global" onPick={(sym) => set("bench", sym)} />
              </div>
            </div>
            <div className="flex-1" />
            {running ? (
              <button onClick={() => { cancelRef.current = true; }} className="text-[11px] font-bold px-4 py-1 rounded bg-rose-500/20 text-rose-300 border border-rose-500/40" data-testid="gapan-cancel">
                <Loader2 className="inline w-3 h-3 animate-spin mr-1" />Cancel · {progress[0]}/{progress[1]}
              </button>
            ) : (
              <Hinted id="gapan-run">
                <button onClick={run} disabled={!targets.length} className="text-[11px] font-bold px-4 py-1 rounded bg-primary text-primary-foreground disabled:opacity-50" data-testid="gapan-run">
                  Run · {targets.length} {s.scope === "pairs" || s.scope === "combos" ? "pairs" : targets.length === 1 ? "name" : "names"}
                </button>
              </Hinted>
            )}
          </div>

          {universePin.state && s.scope === "universe" && (
            <UniversePinBanner pin={universePin} liveTickers={liveUniverseTickers} available={poolTickers} testIdPrefix="gapan-pin" />
          )}
          {runError && <div className="text-[11px] text-rose-400" data-testid="gapan-error">{runError}</div>}
          {runInfo && !running && (
            <div className="text-[10px] text-muted-foreground" data-testid="gapan-run-info">
              Last run: {runInfo.label} · {runInfo.freq} · {runInfo.type === "open" ? "open gaps" : "full gaps"}{runInfo.freq === "hourly" ? ` (${runInfo.hourlyMode === "session" ? "session opens" : "every bar"})` : ""} · {events.length.toLocaleString()} gaps over {runInfo.names} {runInfo.names === 1 ? "series" : "series"} · {formatMoment(runInfo.at, tv)}
              {runInfo.truncated && <span className="text-amber-400"> · stopped at {MAX_EVENTS.toLocaleString()} gaps: raise the minimum size or narrow the scope</span>}
              {stale && <span className="text-amber-400"> · settings changed since: Run again</span>}
              {events.length > MAX_PERSIST_EVENTS && <span> · too many gaps to keep across a reload</span>}
            </div>
          )}

          {/* View filters (no rerun) */}
          {events.length > 0 && (
            <div className="flex flex-wrap items-end gap-3 border border-border rounded p-2">
              <div className="flex flex-col">
                <span className={label}>Direction</span>
                <div className="flex gap-0.5 mt-0.5">
                  {(["both", "up", "down"] as const).map((d) => (
                    <Hinted key={d} id={`gapan-dir-${d}`}><button className={seg(v.dir === d)} onClick={() => setV("dir", d)} data-testid={`gapan-dir-${d}`}>{d === "both" ? "Both" : d === "up" ? "▲ Up" : "▼ Down"}</button></Hinted>
                  ))}
                </div>
              </div>
              <div className="flex flex-col">
                <span className={label}>Earnings gaps</span>
                <Hinted id="gapan-earnings">
                  <select value={v.earnings} onChange={(e) => setV("earnings", e.target.value as ViewSettings["earnings"])} className={`${inputCls} mt-0.5`} data-testid="gapan-earnings">
                    <option value="all">Include</option><option value="only">Only</option><option value="exclude">Exclude</option>
                  </select>
                </Hinted>
              </div>
              <div className="flex flex-col">
                <span className={label}>Horizon</span>
                <div className="flex gap-0.5 mt-0.5">
                  {horizons.map((h, k) => (
                    <Hinted key={h} id="gapan-h"><button className={seg(hIdx === k)} onClick={() => setV("hIdx", k)} data-testid={`gapan-h-${k}`}>{h}{BAR_UNIT[freq]}</button></Hinted>
                  ))}
                </div>
              </div>
              {(tab === "thresholds" || tab === "ttf") && (<>
                <div className="flex flex-col">
                  <span className={label}>Size in</span>
                  <div className="flex gap-0.5 mt-0.5">
                    <Hinted id="gapan-unit-pct"><button className={seg(v.unit === "pct")} onClick={() => setV("unit", "pct")} data-testid="gapan-unit-pct">%</button></Hinted>
                    <Hinted id="gapan-unit-atr"><button className={seg(v.unit === "atr")} onClick={() => setV("unit", "atr")} data-testid="gapan-unit-atr">×ATR</button></Hinted>
                  </div>
                </div>
                <div className="flex flex-col">
                  <span className={label}>Bucket edges</span>
                  <Hinted id="gapan-edges">
                    <input value={v.unit === "pct" ? v.pctEdges : v.atrEdges} onChange={(e) => setV(v.unit === "pct" ? "pctEdges" : "atrEdges", e.target.value)}
                      className={`${inputCls} mt-0.5 w-36`} data-testid="gapan-edges" />
                  </Hinted>
                </div>
              </>)}
              {tab === "thresholds" && (
                <Hinted id="gapan-split-dir">
                  <label className="flex items-center gap-1.5 text-[11px] pb-1 cursor-pointer">
                    <input type="checkbox" checked={v.splitDir} onChange={(e) => setV("splitDir", e.target.checked)} data-testid="gapan-split-dir" /> Split up / down
                  </label>
                </Hinted>
              )}
              {tab === "ttf" && (
                <Hinted id="gapan-by-size">
                  <label className="flex items-center gap-1.5 text-[11px] pb-1 cursor-pointer">
                    <input type="checkbox" checked={v.bySize} onChange={(e) => setV("bySize", e.target.checked)} data-testid="gapan-by-size" /> One curve per size bucket
                  </label>
                </Hinted>
              )}
              {(cond || symFilter) && (
                <div className="flex items-center gap-1 pb-0.5">
                  {symFilter && (
                    <button onClick={() => setSymFilter(null)} className="text-[10px] px-2 py-0.5 rounded-full bg-cyan-500/20 text-cyan-300 border border-cyan-500/40" data-testid="gapan-sym-chip" title="Remove">{symFilter} ✕</button>
                  )}
                  {cond && (
                    <button onClick={() => setCond(null)} className="text-[10px] px-2 py-0.5 rounded-full bg-primary/20 text-primary border border-primary/40" data-testid="gapan-cond-chip" title="Remove">{cond.label} ✕</button>
                  )}
                </div>
              )}
              <span className="text-[10px] text-muted-foreground pb-1" data-testid="gapan-filtered-count">{filtered.length.toLocaleString()} of {events.length.toLocaleString()} gaps</span>
            </div>
          )}

          {/* Results */}
          {running && events.length === 0 && (
            <div className="text-[11px] text-muted-foreground flex items-center gap-2"><Loader2 className="w-3.5 h-3.5 animate-spin" />Loading bars and finding gaps · {progress[0]} / {progress[1]}</div>
          )}
          {!running && events.length === 0 && (
            <div className="text-[11px] text-muted-foreground border border-border rounded p-3" data-testid="gapan-empty">
              {runInfo ? "The last run found no gaps. Try a smaller minimum size or a longer range." : "Pick a scope and bar size, then Run."}
            </div>
          )}
          {events.length > 0 && !running && (
            <div>
              {tab === "summary" && <SummaryView events={filtered} freq={freq} horizons={horizons} hIdx={hIdx} hourlySession={runInfo?.hourlyMode === "session"} />}
              {tab === "thresholds" && <ThresholdsView events={filtered} freq={freq} horizons={horizons} hIdx={hIdx} unit={v.unit} edges={edges} splitDir={v.splitDir} />}
              {tab === "ttf" && <TimeToFillView events={filtered} freq={freq} horizons={horizons} hIdx={hIdx} unit={v.unit} edges={edges} bySize={v.bySize} hourlySession={runInfo?.hourlyMode === "session"} />}
              {tab === "conditions" && <ConditionsView events={filtered} freq={freq} horizons={horizons} hIdx={hIdx} active={cond} onPick={setCond} />}
              {tab === "log" && <GapLogView events={filtered} freq={freq} horizons={horizons} hIdx={hIdx} onChart={toCharts} />}
              {tab === "names" && <ByNameView events={filtered} freq={freq} horizons={horizons} hIdx={hIdx} metas={filteredMetas} onPick={(sym) => { setSymFilter(sym); setTab("summary"); }} />}
            </div>
          )}
          <SkippedNames skipped={skipped} testId="gapan-skipped" />
        </>)}
      </div>
    </div>
  );
}
