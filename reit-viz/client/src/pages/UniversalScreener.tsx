// Universal Hit-Rate Screener — one page that amalgamates the app's signal
// engines (technical / event / valuation / pair) and screens the universe for
// setups with a historically high hit rate AND real firing frequency, then
// shows which of those qualified setups are firing today.
//
// Universe/filter wiring mirrors SetupsScreener (the reference implementation
// for universe mode + 6-level classification + Country/Exchange filters).
// Evaluation runs through the shared buildBacktestResult kernel via
// lib/universalSweep; signal definitions live in lib/universalSignalCatalog.

import { formatMoment } from "@/lib/timeFormat";
import { useTimeView } from "@/lib/timeZone";
import { usePersistedExpanded } from "@/lib/usePersistedExpanded";
import { CreateAlertButton } from "@/stock-alerts/viz/create-alert";
import { universalSetupPrefill } from "@/stock-alerts/viz/universal-prefill";
import { SignalRankPanel } from "@/components/SignalRankPanel";
import { useState, useEffect, useRef, useMemo, useCallback, Fragment } from "react";
import { splitPairSymbol } from "@/lib/pairSymbol";
import { API_BASE } from "@/lib/queryClient";
import { fetchPairsScreen } from "@/lib/pairsScreenFetch";
import { useLocation } from "wouter";
import { useBaskets } from "@/lib/baskets";
import { fetchWorkbookTickers } from "@/lib/fetchWorkbookTickers";
import ClassificationFilters, {
  emptyClassFilters,
  applyClassFilters,
  serializeClassFilters,
  deserializeClassFilters,
  type ClassFilters,
} from "@/components/ClassificationFilters";
import { useGeoFilter } from "@/lib/useGeoFilter";
import { useWorkspaceTab } from "@/lib/workspaceContext";
import { loadServerPref, saveServerPref } from "@/lib/serverPrefs";
import { useSeasonalNow, SeasonalChip } from "@/lib/seasonalNow";
import { useValuationNow, useCrowdingNow, ValuationChip, CrowdingChip } from "@/lib/rowChips";
import { useEarningsNow, EarningsChip } from "@/lib/earningsNow";
import { PENDING_SCREEN_KEY } from "@/components/CommandPalette";
import { useGlobalUniverse } from "@/lib/globalUniverse";
import { computeClassTaxonomy } from "@/lib/classTaxonomy";
import { useExcludedTickers } from "@/lib/excludedTickers";
import { listingPool, manualToListing, priceOnlySet, type ListingRow } from "@/lib/scopeListing";
import { ScopeStartToggle, ScopeBlankLine } from "@/components/ScopeStartToggle";
import { restoredScopeStart, type ScopeStart } from "@/lib/groupScope";
import { useTableWindow } from "@/lib/useTableWindow";
import { PriceOnlyBadge, ScopeSummary } from "@/components/ScopeSummary";
import { useClassTaxonomy, visibleClassKey, PEER_GROUP_KEYS } from "@/lib/classLevels";
import { listedBaskets } from "@/lib/autoBaskets";
import { useTableSort, SortHeader } from "@/lib/useTableSort";
import { useColumnFilters, type FilterColumn, type ColumnFilterState } from "@/lib/columnFilters";
import { ColumnFilterBar, ColumnFilterButton } from "@/components/ColumnFilter";
import { formatHitRate, hitRateColorClass, HORIZONS } from "@/lib/signalUtils";
import {
  UNIVERSAL_SIGNAL_CATALOG,
  defaultEnabledSignalIds,
  VAL_ANY_ID,
  VAL_ANY_DEFAULT_METRIC,
  type SignalFamily,
} from "@/lib/universalSignalCatalog";
import MetricPicker, { VALUATION_CATEGORIES } from "@/components/MetricPicker";
import MetricChangeControl from "@/components/MetricChangeControl";
import { normalizeMetricParam, isPriceMetric } from "@shared/metricChange";
import { getRerateMetric } from "@/lib/valuationRerate";
import {
  runUniversalSweep,
  refreshFiringStatus,
  DEFAULT_SWEEP_SETTINGS,
  BAR_MODE_DEFAULTS,
  type SweepSettings,
  type SweepProgress,
  type QualifiedSetup,
} from "@/lib/universalSweep";
import {
  computeScopeHash,
  saveLibrary,
  loadLatest,
  loadLibrary,
  type SweepLibrary,
} from "@/lib/universalScreenerCache";
import { sendConfigToCharts } from "@/lib/chartIndicatorHandoff";
import { OpenInChartsButton } from "@/components/OpenInChartsButton";
import { AlertMeButton } from "@/components/AlertMeButton";
import DateInput from "@/components/DateInput";
import { universalChartConfig } from "@/lib/universalChartHandoff";
import { Play, Loader2, Flame, LineChart, ExternalLink, ChevronDown, ChevronRight, Bookmark } from "lucide-react";
import { useAlertApply } from "@/lib/alerts";
import { UNIVERSAL_SIGNALS_HANDOFF, type UniversalSignalsHandoff } from "@/lib/universalHandoff";
import { UHS_HINTS } from "@/lib/hints/universalScreener";
import { uhsHead, UHS_EXPANDED_ROWS } from "@/lib/universalScreenerColumns";
import { Hinted, HintExplainer } from "@/components/Hinted";
import { useUniversePin, isTemplateUniverse, makeTemplateUniverse, type TemplateUniverse, type PinMode } from "@/lib/universePin";
import { UniversePinBanner } from "@/components/UniversePinBanner";
import { ValuationAsOfChip } from "@/components/ValuationAsOf";

type UniverseMode = "all" | "classification" | "basket" | "global";

interface TickerRow {
  ticker: string;
  [key: string]: unknown;
}

// Global-universe dimensions beyond the classification levels.
const GEO_DIMS = ["nation", "exchange"];
const globalDimKey = (d: string) => (GEO_DIMS.includes(d) ? d : visibleClassKey(d));
const SETTINGS_KEY = "reit-viz:universal-screener:settings";
const CLASS_FILTERS_KEY = "reit-viz:universal-screener:class-filters";
const SAVED_SCREENS_KEY = "reit-viz:universal-screener:saved-screens";

// A named snapshot of the WHOLE screen configuration: universe scope, every
// filter, and all sweep settings — apply restores everything in one click.
interface SavedScreen {
  id: string;
  name: string;
  settings: SweepSettings;
  universeMode: UniverseMode;
  classifyDim: string;
  classifyVal: string;
  basketId: string;
  globalDim: string;
  globalDimVal: string;
  /** Absent on screens saved before blank starts → "all" (plan D3). */
  globalStart?: ScopeStart;
  classFilters: Record<string, string[]>;
  classSearch: string;
  manualTickers: string[];
  geoNations: string[];
  geoExchanges: string[];
  /** Results-table column filters (lib/columnFilters); absent on older saves. */
  colFilters?: ColumnFilterState;
  /** Exact tickers the screen ran on when saved (lib/universePin); absent on older saves. */
  universe?: TemplateUniverse;
}

// Results-table column filters — keys match the SortHeader/sort accessor keys.
// Labels = the headers (lib/universalScreenerColumns), with the library's horizon.
const uhsColumns = (h: string): FilterColumn<QualifiedSetup>[] => {
  const L = (k: string) => uhsHead(k, { h }).filterLabel;
  return [
    { key: "subject", type: "text", label: L("subject"), get: (r) => r.subject },
    { key: "family", type: "cat", label: L("family"), get: (r) => r.family },
    { key: "signal", type: "cat", label: L("signal"), get: (r) => `${r.signalLabel}${r.source ? ` · on ${r.source}` : ""} ${r.paramsLabel}` },
    { key: "direction", type: "cat", label: L("direction"), get: (r) => r.direction },
    // Stored 0–1, shown as % → filter in the % shown.
    { key: "hitRate", type: "num", label: L("hitRate"), get: (r) => (r.hitRate == null ? null : r.hitRate * 100) },
    { key: "winRate", type: "num", label: L("winRate"), get: (r) => (r.winRate == null ? null : r.winRate * 100) },
    { key: "avgReturn", type: "num", label: L("avgReturn"), get: (r) => r.avgReturn },
    { key: "medianReturn", type: "num", label: L("medianReturn"), get: (r) => r.medianReturn },
    { key: "occurrences", type: "num", label: L("occurrences"), get: (r) => r.occurrences },
    { key: "freqPerYear", type: "num", label: L("freqPerYear"), get: (r) => r.freqPerYear },
    { key: "lastSignalDate", type: "date", label: L("lastSignalDate"), get: (r) => r.lastSignalDate },
    { key: "firing", type: "bool", label: L("firing"), get: (r) => r.firingNow },
  ];
};

function loadSavedScreens(): SavedScreen[] {
  try {
    const raw = JSON.parse(localStorage.getItem(SAVED_SCREENS_KEY) || "[]");
    return Array.isArray(raw) ? raw : [];
  } catch {
    return [];
  }
}
function persistSavedScreens(list: SavedScreen[]): void {
  // Server-synced (shared across computers); localStorage is the boot cache.
  saveServerPref(SAVED_SCREENS_KEY, list);
}

// signalId → optimizer drill-through route (module-level: the catalog is
// static, and the actions cell renders per row per frame).
const OPTIMIZER_ROUTE_BY_SIGNAL = new Map(
  UNIVERSAL_SIGNAL_CATALOG.filter((s) => s.optimizerRoute).map((s) => [s.id, s.optimizerRoute!]),
);

const FAMILY_LABELS: Record<SignalFamily, string> = {
  technical: "Technical",
  event: "Events",
  valuation: "Valuation",
  fundamental: "Fundamentals",
  pair: "Pairs",
};

/**
 * Settings saved in W/M bar mode before the bar-denominated knobs became
 * mode-aware still carry the daily values (a 10-bar cooldown = 10 MONTHS),
 * which starve the sweep. Snap any knob still at the daily default over to
 * its mode default.
 */
function migrateBarModeKnobs(s: SweepSettings): SweepSettings {
  const mode = s.barMode ?? "daily";
  if (mode === "daily") return s;
  const from = BAR_MODE_DEFAULTS.daily;
  const to = BAR_MODE_DEFAULTS[mode];
  const out = { ...s };
  for (const k of Object.keys(from) as (keyof typeof from)[]) {
    if (out[k] === from[k]) (out as any)[k] = to[k];
  }
  return out;
}

function loadSettings(): SweepSettings {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (raw) return migrateBarModeKnobs({ ...DEFAULT_SWEEP_SETTINGS, ...JSON.parse(raw) });
  } catch {}
  return { ...DEFAULT_SWEEP_SETTINGS };
}

function fmtPct(v: number | null | undefined, decimals = 1): string {
  if (v == null || !Number.isFinite(v)) return "—";
  return `${v >= 0 ? "+" : ""}${v.toFixed(decimals)}%`;
}

function retColor(v: number | null | undefined): string {
  if (v == null || !Number.isFinite(v)) return "text-muted-foreground";
  return v >= 0 ? "text-green-400" : "text-red-400";
}

export default function UniversalScreener() {
  const tv = useTimeView();
  const { baskets } = useBaskets();
  const [, navigate] = useLocation();
  const [workbookTickers, setWorkbookTickers] = useState<TickerRow[]>([]);

  useEffect(() => {
    let active = true;
    fetchWorkbookTickers()
      .then((t: TickerRow[]) => { if (active) setWorkbookTickers(t); })
      .catch(() => {});
    return () => { active = false; };
  }, []);

  // ── Universe controls (SetupsScreener wiring) ──────────────────────────────
  const [universeMode, setUniverseMode] = useState<UniverseMode>("all");
  const [classifyDim, setClassifyDim] = useState("sector");
  const [classifyVal, setClassifyVal] = useState("");
  const [basketId, setBasketId] = useState("");
  const { metas: globalMetas } = useGlobalUniverse();
  const [globalDim, setGlobalDim] = useState("sector");
  const [globalDimVal, setGlobalDimVal] = useState("");
  // Blank start on Global (docs/global-blank-start-plan.md): picking the Global mode sets
  // Blank; a saved Global view without it reopens as "all" (as it showed).
  const [globalStart, setGlobalStart] = useState<ScopeStart>("all");
  const classTax = useClassTaxonomy();
  const excludedWb = useExcludedTickers("workbook");
  // Global rows carry their listing, so results never show a row id.
  const globalPool = useMemo(
    () => (universeMode === "global" ? listingPool(workbookTickers as any[], globalMetas as any[], excludedWb) : []),
    [universeMode, workbookTickers, globalMetas, excludedWb],
  );
  const globalTax = useMemo(() => computeClassTaxonomy(globalPool as any[]), [globalPool]);
  const priceOnly = useMemo(() => priceOnlySet(globalPool), [globalPool]);

  const classifyValues = useMemo(() => {
    const vals = new Set<string>();
    for (const t of workbookTickers) { const v = t[classifyDim]; if (v) vals.add(String(v)); }
    return Array.from(vals).sort();
  }, [workbookTickers, classifyDim]);

  const globalDimValues = useMemo(() => {
    const vals = new Set<string>();
    for (const m of globalPool) { const v = m[globalDim]; if (v) vals.add(String(v)); }
    return Array.from(vals).sort();
  }, [globalPool, globalDim]);

  useEffect(() => {
    if (universeMode === "classification" && classifyValues.length && !classifyValues.includes(classifyVal)) {
      setClassifyVal(classifyValues[0]);
    }
  }, [universeMode, classifyValues, classifyVal]);

  const baseUniverseTickers = useMemo(() => {
    if (universeMode === "global") {
      if (globalDimVal) return globalPool.filter((m) => String(m[globalDim] ?? "") === globalDimVal).map((m) => m.ticker);
      return globalPool.map((m) => m.ticker);
    }
    if (workbookTickers.length === 0) return [];
    if (universeMode === "all") return workbookTickers.map((t) => t.ticker);
    if (universeMode === "classification" && classifyVal) {
      return workbookTickers.filter((t) => String(t[classifyDim] ?? "") === classifyVal).map((t) => t.ticker);
    }
    if (universeMode === "basket" && basketId) {
      const b = baskets.find((b) => b.id === basketId);
      return b ? b.tickers : [];
    }
    return [];
  }, [workbookTickers, universeMode, classifyDim, classifyVal, basketId, baskets, globalPool, globalDim, globalDimVal]);

  const [classFilters, setClassFilters] = useState<ClassFilters>(() => {
    try {
      const s = localStorage.getItem(CLASS_FILTERS_KEY);
      if (s) return deserializeClassFilters(JSON.parse(s));
    } catch {}
    return emptyClassFilters();
  });
  useEffect(() => {
    try { localStorage.setItem(CLASS_FILTERS_KEY, JSON.stringify(serializeClassFilters(classFilters))); } catch {}
  }, [classFilters]);
  const [classSearch, setClassSearch] = useState("");
  const [manualTickers, setManualTickers] = useState<Set<string>>(new Set());
  const geoPool = universeMode === "global" ? (globalPool as any[]) : (workbookTickers as any[]);
  const geo = useGeoFilter(geoPool, "universal-geo");

  const clfActive = useMemo(
    () =>
      Object.values(classFilters).some((s) => s.size > 0) ||
      classSearch !== "" ||
      manualTickers.size > 0 ||
      geo.hasActiveGeo,
    [classFilters, classSearch, manualTickers, geo.hasActiveGeo],
  );

  const blankGlobal = universeMode === "global" && globalStart === "blank" && !globalDimVal;
  const universePin = useUniversePin(); // saved screen's exact ticker list (lib/universePin)
  const liveUniverseTickers = useMemo(() => {
    if (!clfActive) return blankGlobal ? [] : baseUniverseTickers;
    const metaBy = new Map<string, any>();
    for (const m of workbookTickers) metaBy.set(String(m.ticker).toUpperCase(), m);
    for (const m of globalMetas as any[]) {
      const k = String(m.ticker).toUpperCase();
      if (!metaBy.has(k)) metaBy.set(k, m);
    }
    for (const m of globalPool) metaBy.set(String(m.ticker).toUpperCase(), m);
    const metas = baseUniverseTickers.map((t) => metaBy.get(String(t).toUpperCase()) ?? { ticker: t });
    const filtered = geo.filterByGeo(applyClassFilters(metas as any[], classFilters, classSearch, manualToListing(manualTickers, globalPool), { blank: blankGlobal, geoActive: geo.hasActiveGeo }));
    return filtered.map((m: any) => m.ticker);
  }, [baseUniverseTickers, clfActive, blankGlobal, geo.hasActiveGeo, workbookTickers, globalMetas, globalPool, classFilters, classSearch, manualTickers, geo.filterByGeo]);
  // Exact mode runs the saved list as-is; live mode keeps the definition above.
  const universeTickers = universePin.tickers ?? liveUniverseTickers;
  const pinAvailable = useMemo(() => {
    const out = new Set<string>();
    for (const t of workbookTickers) out.add(String(t.ticker));
    for (const m of globalMetas as any[]) out.add(String(m.ticker));
    for (const m of globalPool) out.add(String(m.ticker));
    return [...out];
  }, [workbookTickers, globalMetas, globalPool]);
  const scopeRows = useMemo<ListingRow[]>(() => {
    if (universeMode !== "global") return [];
    const by = new Map(globalPool.map((m) => [m.ticker, m] as const));
    return universeTickers.map((t) => by.get(t) ?? { ticker: t });
  }, [universeMode, universeTickers, globalPool]);

  // ── Settings ───────────────────────────────────────────────────────────────
  const [settings, setSettings] = useState<SweepSettings>(loadSettings);
  // Workbook keeps its Max pairs. Global runs every pair unless the user sets one.
  const pairLimit = universeMode === "global" ? settings.maxPairsGlobal ?? Infinity : settings.maxPairs;
  useEffect(() => {
    try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings)); } catch {}
  }, [settings]);
  const set = useCallback(<K extends keyof SweepSettings>(k: K, v: SweepSettings[K]) => {
    setSettings((prev) => ({ ...prev, [k]: v }));
  }, []);

  // Bar-mode change swaps the bar-denominated knobs to the new mode's
  // defaults — but only those still sitting at the OLD mode's defaults, so a
  // user-customized value survives the switch (mirrors the MA Crossover
  // eval-defaults behavior).
  const changeBarMode = useCallback((next: NonNullable<SweepSettings["barMode"]>) => {
    setSettings((prev) => {
      const prevMode = prev.barMode ?? "daily";
      if (prevMode === next) return prev;
      const from = BAR_MODE_DEFAULTS[prevMode];
      const to = BAR_MODE_DEFAULTS[next];
      const out: SweepSettings = { ...prev, barMode: next };
      for (const k of Object.keys(from) as (keyof typeof from)[]) {
        if (prev[k] === from[k]) (out as any)[k] = to[k];
      }
      // Monthly mode has no sub-month horizons.
      if (next === "monthly" && ["1W", "2W"].includes(out.horizon)) out.horizon = "1M";
      return out;
    });
  }, []);

  const toggleFamily = (f: SignalFamily) => {
    setSettings((prev) => ({
      ...prev,
      families: prev.families.includes(f) ? prev.families.filter((x) => x !== f) : [...prev.families, f],
    }));
  };

  // ── Pair enumeration (within-cohort, capped) ───────────────────────────────
  // Cointegration source resolves at Run time instead (server pairs-screen).
  const { pairList, pairTotal } = useMemo((): { pairList: [string, string][]; pairTotal: number } => {
    if (settings.mode === "single" || !settings.families.includes("pair")) return { pairList: [], pairTotal: 0 };
    if (settings.pairSource === "cointegration") return { pairList: [], pairTotal: 0 };
    const metaBy = new Map<string, any>();
    for (const m of workbookTickers) metaBy.set(String(m.ticker).toUpperCase(), m);
    for (const m of globalMetas as any[]) {
      const k = String(m.ticker).toUpperCase();
      if (!metaBy.has(k)) metaBy.set(k, m);
    }
    for (const m of globalPool) metaBy.set(String(m.ticker).toUpperCase(), m);
    // A hand-picked basket IS the peer group: pair every member (a 3-name
    // basket used to yield 1 pair when one name sat in another subindustry).
    const dim = universeMode === "basket" ? "none" : settings.pairCohortDim;
    const byCohort = new Map<string, string[]>();
    for (const t of universeTickers) {
      const m = metaBy.get(String(t).toUpperCase());
      const cohort = dim === "none" ? "all" : String(m?.[dim] ?? "");
      if (!cohort) continue;
      const list = byCohort.get(cohort) ?? [];
      list.push(t);
      byCohort.set(cohort, list);
    }
    const pairs: [string, string][] = [];
    let total = 0;
    for (const members of byCohort.values()) {
      // Workbook cohorts keep their cap: C(12,2)=66 pairs; no-cohort C(30,2)=435.
      // Global cohorts are whole; the visible Max pairs setting bounds the run.
      const capped = universeMode === "global" ? members : members.slice(0, dim === "none" ? 30 : 12);
      total += (capped.length * (capped.length - 1)) / 2;
      for (let i = 0; i < capped.length && pairs.length < pairLimit; i++) {
        for (let j = i + 1; j < capped.length && pairs.length < pairLimit; j++) pairs.push([capped[i], capped[j]]);
      }
    }
    return { pairList: pairs, pairTotal: total };
  }, [settings.mode, settings.families, settings.pairCohortDim, settings.pairSource, pairLimit, universeTickers, workbookTickers, globalMetas, globalPool, universeMode]);

  /** Resolve the pair list from the server cointegration screen (Run time). */
  const resolveCointegratedPairs = useCallback(async (): Promise<[string, string][]> => {
    const data = await fetchPairsScreen({ tickers: universeTickers }, { keep: (r) => r.isCointegrated });
    return (data.results as any[])
      .filter((r) => r.isCointegrated)
      .sort((a, b) => (a.adfPValue ?? 1) - (b.adfPValue ?? 1))
      .slice(0, pairLimit)
      .map((r) => [r.tickerA, r.tickerB] as [string, string]);
  }, [universeTickers, pairLimit]);

  // ── Saved screens (named full-config snapshots) ────────────────────────────
  const [savedScreens, setSavedScreens] = useState<SavedScreen[]>(() => loadSavedScreens());
  const [screenName, setScreenName] = useState("");

  // Hydrate from the server so screens saved on another computer show up.
  useEffect(() => {
    let cancelled = false;
    void loadServerPref<SavedScreen[]>(SAVED_SCREENS_KEY).then((srv) => {
      if (!cancelled && Array.isArray(srv)) setSavedScreens(srv);
    });
    return () => { cancelled = true; };
  }, []);
  const [screensOpen, setScreensOpen] = useState(false);
  const screensRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    function onDown(e: MouseEvent) {
      if (screensRef.current && !screensRef.current.contains(e.target as Node)) setScreensOpen(false);
    }
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, []);

  // Header horizon = the horizon the loaded library was scored at (set from rows
  // below), so a changed-but-not-rerun Horizon control doesn't relabel old numbers.
  const [colH, setColH] = useState<string>(settings.horizon);
  const uhsFilterCols = useMemo(() => uhsColumns(colH), [colH]);
  const cf = useColumnFilters(uhsFilterCols, { persistKey: "universal-screener" });

  const saveScreen = useCallback(() => {
    const name = screenName.trim() || `Screen ${savedScreens.length + 1}`;
    const snap: SavedScreen = {
      id: `scr-${Date.now()}`,
      name,
      settings,
      universeMode, classifyDim, classifyVal, basketId, globalDim, globalDimVal, globalStart,
      classFilters: serializeClassFilters(classFilters),
      classSearch,
      manualTickers: Array.from(manualTickers),
      geoNations: Array.from(geo.state.nations),
      geoExchanges: Array.from(geo.state.exchanges),
      colFilters: cf.filters,
      universe: makeTemplateUniverse(universeTickers),
    };
    const next = [...savedScreens.filter((s) => s.name !== name), snap];
    setSavedScreens(next);
    persistSavedScreens(next);
    setScreenName("");
  }, [screenName, savedScreens, settings, universeMode, classifyDim, classifyVal, basketId, globalDim, globalDimVal, globalStart, classFilters, classSearch, manualTickers, geo.state.nations, geo.state.exchanges, cf.filters, universeTickers]);

  const [choosingScreen, setChoosingScreen] = useState<string | null>(null);
  // mode: how to use the saved list; omitted (command-palette hand-off) = live, kept for the diff banner.
  const applyScreen = useCallback((s: SavedScreen, mode?: PinMode) => {
    setSettings(migrateBarModeKnobs({ ...DEFAULT_SWEEP_SETTINGS, ...s.settings }));
    setUniverseMode(s.universeMode);
    setClassifyDim(visibleClassKey(s.classifyDim));
    setClassifyVal(s.classifyVal);
    setBasketId(s.basketId);
    setGlobalDim(globalDimKey(s.globalDim));
    setGlobalDimVal(s.globalDimVal);
    setGlobalStart(restoredScopeStart({ start: s.globalStart, source: s.universeMode === "global" ? "global" : undefined }) ?? "all");
    setClassFilters(deserializeClassFilters(s.classFilters));
    setClassSearch(s.classSearch ?? "");
    setManualTickers(new Set(Array.isArray(s.manualTickers) ? s.manualTickers : []));
    geo.setNations(new Set(Array.isArray(s.geoNations) ? s.geoNations : []));
    geo.setExchanges(new Set(Array.isArray(s.geoExchanges) ? s.geoExchanges : []));
    if (s.colFilters !== undefined) cf.setAll(s.colFilters);
    if (isTemplateUniverse(s.universe)) universePin.use(s.name, s.universe, mode ?? "live");
    else universePin.clear();
    setChoosingScreen(null);
    setScreensOpen(false);
  }, [geo, cf.setAll, universePin.use, universePin.clear]);

  const deleteScreen = useCallback((id: string) => {
    setSavedScreens((prev) => {
      const next = prev.filter((s) => s.id !== id);
      persistSavedScreens(next);
      return next;
    });
  }, []);

  // Consume a command-palette hand-off: apply the named screen once the saved
  // list (server hydration included) contains it. Key survives until matched.
  useEffect(() => {
    const tryApply = () => {
      let name: string | null = null;
      try { name = sessionStorage.getItem(PENDING_SCREEN_KEY); } catch {}
      if (!name) return;
      const s = savedScreens.find((x) => x.name === name);
      if (s) {
        try { sessionStorage.removeItem(PENDING_SCREEN_KEY); } catch {}
        applyScreen(s);
      }
    };
    tryApply();
    window.addEventListener("reit-viz:pending-saved-action", tryApply);
    return () => window.removeEventListener("reit-viz:pending-saved-action", tryApply);
  }, [savedScreens, applyScreen]);

  // ── Run state ──────────────────────────────────────────────────────────────
  const [isRunning, setIsRunning] = useState(false);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [progress, setProgress] = useState<SweepProgress>({ done: 0, total: 0 });
  const [rows, setRows] = useState<QualifiedSetup[]>([]);
  useEffect(() => { setColH(rows[0]?.horizon || settings.horizon); }, [rows, settings.horizon]);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [lastRunAt, setLastRunAt] = useState<string | null>(null);
  const [refreshedAt, setRefreshedAt] = useState<string | null>(null);
  const [loadedScopeHash, setLoadedScopeHash] = useState<string | null>(null);
  const [loadedScopeDesc, setLoadedScopeDesc] = useState<string | null>(null);
  const [resolvedPairCount, setResolvedPairCount] = useState<number | null>(null);
  const cancelRef = useRef(false);

  const resolvedSettings = useMemo<SweepSettings>(
    () => ({
      ...settings,
      enabledSignalIds:
        settings.enabledSignalIds.length > 0 ? settings.enabledSignalIds : defaultEnabledSignalIds(),
    }),
    [settings],
  );
  // "Backtest in Universal" from Gap Fill / Levels / Pattern Screener: select
  // just those events (their families switched on), keep the universe, don't
  // auto-run. The chip names the source and can undo the selection.
  const [signalHandoff, setSignalHandoff] = useState<{ from: string; labels: string[]; prev: { ids: string[]; families: SweepSettings["families"] } } | null>(null);
  useAlertApply(UNIVERSAL_SIGNALS_HANDOFF, (c: UniversalSignalsHandoff) => {
    const defs = (c?.signalIds ?? []).map((id) => UNIVERSAL_SIGNAL_CATALOG.find((d) => d.id === id)).filter(Boolean) as typeof UNIVERSAL_SIGNAL_CATALOG;
    if (!defs.length) return;
    setSettings((prev) => {
      setSignalHandoff({ from: String(c.from ?? "another page"), labels: defs.map((d) => d.label), prev: { ids: prev.enabledSignalIds, families: prev.families } });
      return { ...prev, enabledSignalIds: defs.map((d) => d.id), families: [...new Set([...prev.families, ...defs.map((d) => d.family)])] };
    });
    // The source page's timeframe (a weekly Levels scan backtests on weekly bars).
    if (c.barMode === "daily" || c.barMode === "weekly" || c.barMode === "monthly") changeBarMode(c.barMode);
  });

  // In cointegration mode the pair list is resolved server-side at Run time,
  // so it stays out of the hash — pairSource + tickers + settings determine it.
  const scopeHash = useMemo(
    () =>
      computeScopeHash({
        tickers: universeTickers,
        pairList: settings.pairSource === "cointegration" ? [] : pairList,
        settings: resolvedSettings,
      }),
    [universeTickers, pairList, resolvedSettings, settings.pairSource],
  );
  const scopeDescription = useMemo(() => {
    const modeDesc =
      universeMode === "classification" ? `${classifyDim}=${classifyVal}`
      : universeMode === "basket" ? (baskets.find((b) => b.id === basketId)?.name ?? "basket")
      : universeMode === "global" ? `global${globalDimVal ? ` ${globalDim}=${globalDimVal}` : ""}`
      : "all workbook";
    const pairsDesc = settings.mode !== "single" ? ` · ${pairList.length} pairs` : "";
    return `${modeDesc} · ${universeTickers.length} tickers${pairsDesc}`;
  }, [universeMode, classifyDim, classifyVal, basketId, baskets, globalDim, globalDimVal, universeTickers.length, pairList.length, settings.mode]);

  // The loaded library's own build inputs — used when re-persisting on a
  // firing refresh so the saved record keeps the settings/counts that
  // actually produced its rows (not whatever the controls show right now).
  const loadedLibRef = useRef<{ settings: SweepSettings; universeCount: number; pairCount: number } | null>(null);
  /** The settings the rows on screen were built with: the loaded / last-run library's own
   *  (a library saved before bar modes existed was daily), else the controls (a cancelled
   *  run's partial rows). Refresh and the nightly alert re-detect with these. */
  const rowsSettings = (): SweepSettings => {
    const s = loadedLibRef.current?.settings;
    return s ? { ...settings, ...s, barMode: s.barMode ?? "daily" } : settings;
  };
  const hasRunRef = useRef(false);
  // Scope hash of the library the current-scope restore below swapped in
  // (null until it has). Also fences the latest-library mount restore so a
  // slower loadLatest() can't stamp another library's metadata over it.
  const restoredScopeRef = useRef<string | null>(null);

  // Restore the most recent cached library on mount (staleness surfaced in
  // the header; a differing current scope shows a "Run to rebuild" note).
  useEffect(() => {
    let active = true;
    loadLatest().then((lib) => {
      // A run that started before this async load resolved wins outright —
      // stamping the old library's metadata over it would mislabel the rows.
      if (!active || !lib || hasRunRef.current || restoredScopeRef.current) return;
      setRows((prev) => (prev.length === 0 ? lib.rows : prev));
      setLastRunAt(lib.builtAt);
      setRefreshedAt(lib.refreshedAt ?? null);
      setLoadedScopeHash(lib.scopeHash);
      setLoadedScopeDesc(lib.scopeDescription);
      loadedLibRef.current = {
        settings: lib.settings,
        universeCount: lib.universeCount,
        pairCount: lib.pairCount,
      };
    });
    return () => { active = false; };
  }, []);

  // Prefer the cached library for the CURRENT scope. The mount restore above
  // grabs the most recent build regardless of scope (the universe hasn't
  // resolved yet at mount, so the current hash is unknowable then); once the
  // controls resolve to a scope that has its own cached library, swap it in
  // so the table shows that scope's rows — firing status as last stored;
  // "Refresh firing status" updates it — without pressing Run. Only while
  // nothing has run this mount and nothing is in flight: a run's rows win.
  useEffect(() => {
    if (hasRunRef.current || isRunning || isRefreshing || universeTickers.length === 0) return;
    if (restoredScopeRef.current === scopeHash) return;
    let active = true;
    loadLibrary(scopeHash).then((lib) => {
      if (!active || !lib || hasRunRef.current) return;
      restoredScopeRef.current = lib.scopeHash;
      setRows(lib.rows);
      setLastRunAt(lib.builtAt);
      setRefreshedAt(lib.refreshedAt ?? null);
      setLoadedScopeHash(lib.scopeHash);
      setLoadedScopeDesc(lib.scopeDescription);
      loadedLibRef.current = {
        settings: lib.settings,
        universeCount: lib.universeCount,
        pairCount: lib.pairCount,
      };
    });
    return () => { active = false; };
  }, [scopeHash, universeTickers.length, isRunning, isRefreshing]);

  const persistLibrary = useCallback(
    (
      nextRows: QualifiedSetup[],
      builtAt: string,
      opts: {
        hash: string;
        desc: string;
        refreshed?: string;
        meta: { settings: SweepSettings; universeCount: number; pairCount: number };
      },
    ) => {
      const lib: SweepLibrary = {
        version: 1,
        builtAt,
        refreshedAt: opts.refreshed,
        scopeHash: opts.hash,
        scopeDescription: opts.desc,
        universeCount: opts.meta.universeCount,
        pairCount: opts.meta.pairCount,
        settings: opts.meta.settings,
        rows: nextRows,
      };
      void saveLibrary(lib);
      setLoadedScopeHash(opts.hash);
      setLoadedScopeDesc(opts.desc);
      loadedLibRef.current = opts.meta;
    },
    [],
  );

  const handleRun = async () => {
    const singleCount = settings.mode === "pair" ? 0 : universeTickers.length;
    const usesCoint = settings.mode !== "single" && settings.pairSource === "cointegration";
    if (singleCount === 0 && pairList.length === 0 && !usesCoint) {
      setErrorMsg("Universe is empty — nothing to screen.");
      return;
    }
    setErrorMsg(null);
    setIsRunning(true);
    cancelRef.current = false;
    hasRunRef.current = true;
    setRows([]);
    try {
      let runPairList = pairList;
      if (usesCoint) {
        setProgress({ done: 0, total: 0, subject: "cointegration screen…" });
        runPairList = await resolveCointegratedPairs();
        setResolvedPairCount(runPairList.length);
        if (runPairList.length === 0 && singleCount === 0) {
          setErrorMsg("Cointegration screen returned no qualifying pairs for this universe.");
          setIsRunning(false);
          return;
        }
      }
      // Rows land in bursts, so a run of thousands doesn't re-sort per name.
      let pending: QualifiedSetup[] = [];
      let flushTimer: ReturnType<typeof setTimeout> | null = null;
      const finalRows = await runUniversalSweep({
        tickers: universeTickers,
        pairList: runPairList,
        settings: resolvedSettings,
        onProgress: setProgress,
        onRows: (r) => {
          pending.push(...r);
          if (flushTimer) return;
          flushTimer = setTimeout(() => {
            flushTimer = null;
            const batch = pending;
            pending = [];
            setRows((prev) => [...prev, ...batch]);
          }, 300);
        },
        cancelRef,
        priceOnly,
      });
      if (flushTimer) clearTimeout(flushTimer);
      setRows(finalRows);
      setRefreshedAt(null);
      if (!cancelRef.current) {
        const builtAt = new Date().toISOString();
        setLastRunAt(builtAt);
        persistLibrary(finalRows, builtAt, {
          hash: scopeHash,
          desc: scopeDescription,
          meta: {
            settings: resolvedSettings,
            universeCount: universeTickers.length,
            pairCount: runPairList.length,
          },
        });
      } else {
        // Cancelled: the partial rows belong to NO library. Drop the loaded-
        // library linkage so a firing refresh can't overwrite a saved library
        // with this incomplete set.
        setLastRunAt(null);
        setLoadedScopeHash(null);
        setLoadedScopeDesc(null);
        loadedLibRef.current = null;
      }
    } catch (e: any) {
      setErrorMsg(String(e?.message ?? e));
    } finally {
      setIsRunning(false);
    }
  };

  const handleRefreshFiring = async () => {
    if (rows.length === 0) return;
    setIsRefreshing(true);
    cancelRef.current = false;
    try {
      // Re-detect with the settings that BUILT these rows (bar mode, warm-up, firing window),
      // not whatever the controls show now. A weekly library re-detected on daily bars
      // would report daily firings under weekly labels.
      const updated = await refreshFiringStatus(rows, rowsSettings(), setProgress, cancelRef);
      setRows(updated);
      const now = new Date().toISOString();
      setRefreshedAt(now);
      // Re-persist ONLY when a saved library is loaded, under its own
      // metadata — never the current controls' settings/counts.
      if (loadedScopeHash && lastRunAt && loadedScopeDesc && loadedLibRef.current) {
        persistLibrary(updated, lastRunAt, {
          hash: loadedScopeHash,
          desc: loadedScopeDesc,
          refreshed: now,
          meta: loadedLibRef.current,
        });
      }
    } finally {
      setIsRefreshing(false);
    }
  };

  // ── View + sort ────────────────────────────────────────────────────────────
  const [view, setView] = useState<"firing" | "library" | "rank">("firing");
  const [expandedKey, setExpandedKey] = usePersistedExpanded<string | null>("universal", null);
  const [signalPickerOpen, setSignalPickerOpen] = useState(false);
  const sort = useTableSort<QualifiedSetup>("hitRate", "desc", "desc", "universal-screener");

  // ── Saved workspace (settings + filters + view; run rows are not saved) ──
  // A command-palette saved-screen hand-off pending at mount wins over the
  // mount-time snapshot restore: skip the screen-config fields that time.
  const skipScreenRestoreOnce = useRef<boolean>((() => {
    try { return !!sessionStorage.getItem(PENDING_SCREEN_KEY); } catch { return false; }
  })());
  const serializeWorkspace = useCallback(() => ({
    settings,
    universeMode, classifyDim, classifyVal, basketId, globalDim, globalDimVal, globalStart,
    classFilters: serializeClassFilters(classFilters),
    classSearch,
    manualTickers: Array.from(manualTickers),
    geoNations: Array.from(geo.state.nations),
    geoExchanges: Array.from(geo.state.exchanges),
    colFilters: cf.filters,
    view,
    sortKey: sort.sortKey,
    sortDir: sort.sortDir,
    universePin: universePin.serialize(),
  }), [settings, universeMode, classifyDim, classifyVal, basketId, globalDim, globalDimVal, globalStart, classFilters, classSearch, manualTickers, geo.state.nations, geo.state.exchanges, cf.filters, view, sort.sortKey, sort.sortDir, universePin.serialize]);
  const restoreWorkspace = useCallback((s: any) => {
    if (!s || typeof s !== "object") return;
    if (s.view === "firing" || s.view === "library" || s.view === "rank") setView(s.view);
    if (typeof s.sortKey === "string") sort.setSort(s.sortKey, s.sortDir === "asc" ? "asc" : "desc");
    if (skipScreenRestoreOnce.current) { skipScreenRestoreOnce.current = false; return; }
    if (s.settings && typeof s.settings === "object") {
      setSettings(migrateBarModeKnobs({ ...DEFAULT_SWEEP_SETTINGS, ...s.settings }));
    }
    if (s.universeMode === "all" || s.universeMode === "classification" || s.universeMode === "basket" || s.universeMode === "global") setUniverseMode(s.universeMode);
    if (typeof s.classifyDim === "string") setClassifyDim(visibleClassKey(s.classifyDim));
    if (typeof s.classifyVal === "string") setClassifyVal(s.classifyVal);
    if (typeof s.basketId === "string") setBasketId(s.basketId);
    if (typeof s.globalDim === "string") setGlobalDim(globalDimKey(s.globalDim));
    if (typeof s.globalDimVal === "string") setGlobalDimVal(s.globalDimVal);
    const savedStart = restoredScopeStart({ start: s.globalStart, source: s.universeMode === "global" ? "global" : undefined });
    if (savedStart) setGlobalStart(savedStart);
    if (s.classFilters !== undefined) setClassFilters(deserializeClassFilters(s.classFilters));
    if (typeof s.classSearch === "string") setClassSearch(s.classSearch);
    if (Array.isArray(s.manualTickers)) setManualTickers(new Set(s.manualTickers));
    if (Array.isArray(s.geoNations)) geo.setNations(new Set(s.geoNations));
    if (Array.isArray(s.geoExchanges)) geo.setExchanges(new Set(s.geoExchanges));
    if (s.colFilters !== undefined) cf.setAll(s.colFilters);
    if ("universePin" in s) universePin.hydrate(s.universePin);
  }, [sort.setSort, geo.setNations, geo.setExchanges, cf.setAll, universePin.hydrate]);
  useWorkspaceTab("universal-screener", serializeWorkspace, restoreWorkspace);
  // Runs after the mount-time restore above: the skip only ever applies to it.
  useEffect(() => { skipScreenRestoreOnce.current = false; }, []);

  // Seasonal-window chips on result rows (lazy: only fetched once results exist).
  const seasonal = useSeasonalNow(rows.length > 0);

  // Depend on sort.apply (stable per sortKey/sortDir), not the sort object —
  // useTableSort returns a fresh object literal every render, which would
  // defeat this memo and re-sort the full library on every progress tick.
  const sortApply = sort.apply;
  // View filter → baseRows (column-filter popovers' value lists) → column filters → sort.
  const baseRows = useMemo(() => (view === "firing" ? rows.filter((r) => r.firingNow) : rows), [rows, view]);
  const filteredRows = useMemo(() => cf.apply(baseRows), [cf.apply, baseRows]);
  const visibleRows = useMemo(() => {
    return sortApply(filteredRows, (row, key) => {
      switch (key) {
        case "subject": return row.subject;
        case "family": return row.family;
        case "signal": return `${row.signalLabel}${row.source ? ` · on ${row.source}` : ""} ${row.paramsLabel}`;
        case "direction": return row.direction;
        case "lastSignalDate": return row.lastSignalDate;
        // Desc (the default): firing rows first, then most-recent signals.
        case "firing": return row.firingNow ? Number.MAX_SAFE_INTEGER : -(row.lastSignalBarsAgo ?? Number.MAX_SAFE_INTEGER);
        default: return row[key as keyof QualifiedSetup] as number;
      }
    });
  }, [filteredRows, sortApply]);
  // Results-table header cell: plain-English label + hover definition (lib/universalScreenerColumns).
  const uhsTh = (k: string, align: "left" | "right" | "center") => {
    const c = uhsHead(k, { h: colH });
    return (
      <SortHeader label={<span className={`inline-block whitespace-normal max-w-[6.5rem] ${align === "right" ? "text-right" : align === "center" ? "text-center" : "text-left"}`}>{c.label}</span>}
        columnKey={k} sort={sort} hint={c.hint} hintId={c.hintId} align={align}
        filter={<ColumnFilterButton cf={cf} columnKey={k} rows={baseRows} />} />
    );
  };

  const firingCount = useMemo(() => rows.filter((r) => r.firingNow).length, [rows]);

  // Valuation + crowding chips for displayed subjects (pair subjects split into legs).
  const chipTickers = useMemo(() => {
    const s = new Set<string>();
    // Price-only names have no valuation or crowding data to ask for.
    for (const r of visibleRows) for (const leg of r.subject.split("/")) if (leg && !priceOnly.has(leg)) s.add(leg);
    return [...s];
  }, [visibleRows, priceOnly]);
  const expandedIdx = useMemo(() => (expandedKey == null ? -1 : visibleRows.findIndex((r) => r.key === expandedKey)), [visibleRows, expandedKey]);
  const win = useTableWindow(visibleRows.length, 22, expandedIdx >= 0 ? { index: expandedIdx, height: 84 } : null);
  const valuation = useValuationNow(rows.length > 0, chipTickers);
  const crowding = useCrowdingNow(rows.length > 0, chipTickers);
  const earnings = useEarningsNow(rows.length > 0);

  // Research view on Charts: the series the setup fired on (price / the
  // valuation metric / the A/B ratio) + the matching indicator + its entries.
  const openOnChart = (r: QualifiedSetup) => {
    let subject = r.subject;
    if (r.mode === "pair") {
      const legs = splitPairSymbol(r.subject);
      if (!legs) return;
      subject = `${legs[0]}/${legs[1]}`;
    }
    // The bars the library was built on (rowsSettings): weekly / monthly setups plot their
    // indicators on those bars.
    const cfg = universalChartConfig(r.signalId, r.presetId, subject, r.mode, rowsSettings().barMode ?? "daily");
    // As-of run: Trendlines v2 on Charts replays the same day (other overlays have no anchor).
    const asOf = resolvedSettings.asOf;
    const indicators = asOf ? cfg.indicators.map((d) => (d.kind === "autoTrendlines" ? { ...d, anchorDate: asOf } : d)) : cfg.indicators;
    const libBar = rowsSettings().barMode ?? "daily";
    const label = `${r.mode === "pair" ? `Pair ${subject} · ` : ""}${r.signalLabel}${r.source ? ` on ${r.source}` : ""} ${r.paramsLabel} (${r.direction})${libBar !== "daily" ? ` · ${libBar} bars` : ""}${asOf ? ` @ ${asOf}` : ""}`;
    sendConfigToCharts({
      ticker: subject,
      // A technical setup found on a metric (P14) opens that metric's chart.
      series: r.source ? { kind: "metric", metric: r.source } : cfg.series,
      label,
      source: "research:universal",
      indicators,
      signals: r.recentSignalDates.map((date) => ({ date, direction: r.direction === "long" ? "up" : "down", label: r.signalLabel })),
    });
  };

  // Plain "open in Charts" symbol (same pair form as openOnChart).
  const chartSymbolOf = (r: QualifiedSetup): string | null => {
    if (r.mode !== "pair") return r.subject;
    const legs = splitPairSymbol(r.subject);
    return legs ? `${legs[0]}/${legs[1]}` : null;
  };

  const busy = isRunning || isRefreshing;

  // ── Render ─────────────────────────────────────────────────────────────────
  return (
    <div className="flex flex-col h-full bg-background text-foreground" data-testid="universal-screener-page">
      {/* Universe bar */}
      <div className="flex flex-col gap-2 px-3 py-2 border-b border-border bg-card/30 flex-shrink-0">
        <div className="flex items-center gap-2 flex-wrap text-[11px]">
          <span className="inline-flex items-center gap-1 text-sm font-bold">
            <Flame className="w-4 h-4 text-primary" /> Universal Hit-Rate Screener
          </span>
          <span className="text-[10px] text-muted-foreground">
            Screens every signal family for setups with historical hit rate above your threshold that fire regularly — then shows what's on today.
          </span>
          {settings.families.includes("valuation") && <ValuationAsOfChip tickers={universeTickers} testId="uhs-asof-chip" />}
        </div>

        <div className="flex items-center gap-2 flex-wrap text-[11px]">
          <Hinted id="uhs-universe-mode"><select
            value={universeMode}
            onChange={(e) => {
              // Picking Global starts blank (docs/global-blank-start-plan.md).
              if (e.target.value === "global" && universeMode !== "global") setGlobalStart("blank");
              setUniverseMode(e.target.value as UniverseMode);
            }}
            className="bg-background border border-border rounded px-1.5 py-0.5 text-[11px]"
            data-testid="uhs-universe-mode"
          >
            <option value="all">All workbook</option>
            <option value="classification">Classification</option>
            <option value="basket">Basket</option>
            <option value="global">Global universe</option>
          </select></Hinted>
          {universeMode === "classification" && (
            <>
              <Hinted id="uhs-classify-dim"><select value={classifyDim} onChange={(e) => setClassifyDim(e.target.value)}
                className="bg-background border border-border rounded px-1.5 py-0.5 text-[11px]" data-testid="uhs-classify-dim">
                {classTax.keys.map((d) => <option key={d} value={d}>{classTax.label(d)}</option>)}
              </select></Hinted>
              <Hinted id="uhs-classify-val"><select value={classifyVal} onChange={(e) => setClassifyVal(e.target.value)}
                className="bg-background border border-border rounded px-1.5 py-0.5 text-[11px] max-w-[180px]" data-testid="uhs-classify-val">
                {classifyValues.map((v) => <option key={v} value={v}>{v}</option>)}
              </select></Hinted>
            </>
          )}
          {universeMode === "basket" && (
            <Hinted id="uhs-basket-select"><select value={basketId} onChange={(e) => setBasketId(e.target.value)}
              className="bg-background border border-border rounded px-1.5 py-0.5 text-[11px] max-w-[200px]"
              data-testid="uhs-basket-select">
              <option value="">Pick basket…</option>
              {listedBaskets(baskets, basketId).map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
            </select></Hinted>
          )}
          {universeMode === "global" && (
            <>
              <Hinted id="uhs-global-dim"><select value={globalDim} onChange={(e) => setGlobalDim(e.target.value)}
                className="bg-background border border-border rounded px-1.5 py-0.5 text-[11px]" data-testid="uhs-global-dim">
                {[...globalTax.keys, ...GEO_DIMS].map((d) => (
                  <option key={d} value={d}>{GEO_DIMS.includes(d) ? d : globalTax.label(d)}</option>
                ))}
              </select></Hinted>
              <Hinted id="uhs-global-val"><select value={globalDimVal} onChange={(e) => setGlobalDimVal(e.target.value)}
                className="bg-background border border-border rounded px-1.5 py-0.5 text-[11px] max-w-[180px]" data-testid="uhs-global-val">
                <option value="">{globalStart === "blank" ? "(no group)" : "All"}</option>
                {globalDimValues.map((v) => <option key={v} value={v}>{v}</option>)}
              </select></Hinted>
              <ScopeStartToggle start={globalStart} onChange={setGlobalStart} testIdPrefix="uhs-global" />
            </>
          )}
          <Hinted id="uhs-universe-count"><span className="text-[10px] text-muted-foreground font-mono" data-testid="uhs-universe-count">
            {universeTickers.length} tickers
            {settings.mode !== "single" && settings.families.includes("pair") &&
              (settings.pairSource === "cointegration"
                ? ` → cointegrated pairs${resolvedPairCount !== null ? ` (${resolvedPairCount})` : " (resolved at Run)"}`
                : ` → ${pairList.length.toLocaleString()}${pairTotal > pairList.length ? ` of ${pairTotal.toLocaleString()}` : ""} pairs`)}
          </span></Hinted>
          {geo.geoFilterUI}
        </div>

        <ClassificationFilters
          filters={classFilters}
          onFiltersChange={setClassFilters}
          search={classSearch}
          onSearchChange={setClassSearch}
          manualTickers={manualTickers}
          onManualTickersChange={setManualTickers}
          filteredCount={universeTickers.length}
          totalCount={baseUniverseTickers.length}
          testIdPrefix="uhs-clf"
          tickerPoolOverride={universeMode === "global" ? globalPool : undefined}
        />

        {universePin.state && (
          <UniversePinBanner pin={universePin} liveTickers={liveUniverseTickers} available={pinAvailable} testIdPrefix="uhs-pin" />
        )}

        {universeMode === "global" && (
          <div className="space-y-0.5" data-testid="uhs-global-notes">
            {blankGlobal && !clfActive ? <ScopeBlankLine testIdPrefix="uhs-global" /> : <ScopeSummary rows={scopeRows} testIdPrefix="uhs-scope" />}
            <div className="text-[10px] text-muted-foreground" data-testid="uhs-price-only-note">
              Valuation and fundamental signals need workbook data, so price-only names run price-based signals only.
            </div>
            {settings.mode !== "single" && settings.families.includes("pair") && settings.pairSource === "cointegration" && (
              <div className="text-[10px] text-yellow-400" data-testid="uhs-coint-note">
                Cointegrated pairs have no name limit: the server tests all {((universeTickers.length * (universeTickers.length - 1)) / 2).toLocaleString()} pairs in scope, then {pairLimit === Infinity ? "every cointegrated pair is" : `the best ${pairLimit.toLocaleString()} (Max pairs) are`} swept.
              </div>
            )}
          </div>
        )}

        {/* Settings row */}
        <div className="flex items-center gap-2 flex-wrap text-[11px]">
          <div className="flex items-center rounded border border-border overflow-hidden">
            {(["single", "both", "pair"] as const).map((m) => (
              <Hinted key={m} id={`uhs-mode-${m}`}><button
                type="button"
                onClick={() => set("mode", m)}
                data-testid={`uhs-mode-${m}`}
                className={`px-2 py-0.5 text-[10px] font-mono ${settings.mode === m ? "bg-primary/20 text-primary" : "text-muted-foreground hover:text-foreground"}`}
              >
                {m === "single" ? "Singles" : m === "pair" ? "Pairs" : "Both"}
              </button></Hinted>
            ))}
          </div>
          <HintExplainer id="uhs-mode" />
          {UNIVERSAL_SIGNAL_CATALOG.length > 0 &&
            (Object.keys(FAMILY_LABELS) as SignalFamily[]).map((f) => {
              const on = settings.families.includes(f);
              const available = UNIVERSAL_SIGNAL_CATALOG.some((s) => s.family === f);
              return (
                <Hinted key={f} id={`uhs-family-${f}`} hint={available ? undefined : "No signals in this family yet — nothing to switch on."}><button
                  type="button"
                  disabled={!available}
                  onClick={() => toggleFamily(f)}
                  data-testid={`uhs-family-${f}`}
                  className={`text-[10px] font-mono px-2 py-0.5 rounded border transition-colors ${
                    !available
                      ? "opacity-40 border-border text-muted-foreground"
                      : on
                        ? "bg-primary/15 text-primary border-primary/40"
                        : "bg-background text-muted-foreground border-border hover:text-foreground"
                  }`}
                >
                  {on ? "✓ " : "+ "}{FAMILY_LABELS[f]}
                </button></Hinted>
              );
            })}
          {settings.families.includes("technical") && settings.mode !== "pair" && (
            <span className="flex items-center gap-1 text-muted-foreground" data-testid="uhs-tech-source-wrap">
              <Hinted id="uhs-tech-source" span hint={{ does: "What the technical signals read: price (default) or a workbook metric, e.g. an RSI or z-score extreme on P/FFO FY2.", read: "On a metric, the close-only technical signals (z-scores, percentiles, RSI-on-close, rank / regression extremes, TD Setup…) detect on the metric carried onto price dates; hit rate and returns are still measured on price. Rows say “on <metric>”.", note: "Signals that need highs / lows or volume are off. Names whose metric is quarterly / monthly, has gaps or reaches zero or below run no technical signals. Pairs and the other families are unchanged. Changes the library's scope, so it re-runs." }}><span>Technical on</span></Hinted>
              <MetricChangeControl metric={settings.techSource ?? "close"} onChange={(v) => { const m = normalizeMetricParam(v.metric); setSettings((prev) => { const { techSource: _t, ...rest } = prev; return isPriceMetric(m) ? rest : { ...rest, techSource: m }; }); }} testIdPrefix="uhs-tech-source" hideChange disabled={isRunning} />
            </span>
          )}
          <Hinted id="uhs-bar-mode"><label className="flex items-center gap-1 text-muted-foreground">
            Bars
            <select value={settings.barMode ?? "daily"} onChange={(e) => changeBarMode(e.target.value as NonNullable<SweepSettings["barMode"]>)}
              className="bg-background border border-border rounded px-1 py-0.5 text-[11px]" data-testid="uhs-bar-mode">
              <option value="daily">D</option>
              <option value="weekly">W</option>
              <option value="monthly">M</option>
            </select>
          </label></Hinted>
          <HintExplainer id="uhs-bar-mode" />
          <Hinted id="uhs-horizon"><label className="flex items-center gap-1 text-muted-foreground">
            Horizon
            <select value={settings.horizon} onChange={(e) => set("horizon", e.target.value)}
              className="bg-background border border-border rounded px-1 py-0.5 text-[11px]" data-testid="uhs-horizon">
              {(settings.barMode === "monthly" ? HORIZONS.filter((h) => !["1W", "2W"].includes(h.label)) : HORIZONS).map((h) => <option key={h.label} value={h.label}>{h.label}</option>)}
            </select>
          </label></Hinted>
          <Hinted id="uhs-hit-threshold"><label className="flex items-center gap-1 text-muted-foreground">
            Hit% &gt;
            <input type="number" min={0} max={100} step={5}
              value={Math.round(settings.hitRateThreshold * 100)}
              onChange={(e) => set("hitRateThreshold", (parseFloat(e.target.value) || 0) / 100)}
              className="w-12 bg-background border border-border rounded px-1 py-0.5 text-[11px]" data-testid="uhs-hit-threshold" />
          </label></Hinted>
          <Hinted id="uhs-target-pct"><label className="flex items-center gap-1 text-muted-foreground">
            Target%
            <input type="number" min={0} step={1} value={settings.targetPct}
              onChange={(e) => set("targetPct", parseFloat(e.target.value) || 0)}
              className="w-12 bg-background border border-border rounded px-1 py-0.5 text-[11px]" data-testid="uhs-target-pct" />
          </label></Hinted>
          <Hinted id="uhs-min-occ"><label className="flex items-center gap-1 text-muted-foreground">
            Min occ
            <input type="number" min={1} step={1} value={settings.minOccurrences}
              onChange={(e) => set("minOccurrences", Math.max(1, Math.round(parseFloat(e.target.value) || 1)))}
              className="w-12 bg-background border border-border rounded px-1 py-0.5 text-[11px]" data-testid="uhs-min-occ" />
          </label></Hinted>
          <Hinted id="uhs-freq-floor"><label className="flex items-center gap-1 text-muted-foreground">
            Freq/yr ≥
            <input type="number" min={0} step={1} value={settings.freqFloorPerYear}
              onChange={(e) => set("freqFloorPerYear", parseFloat(e.target.value) || 0)}
              className="w-12 bg-background border border-border rounded px-1 py-0.5 text-[11px]" data-testid="uhs-freq-floor" />
          </label></Hinted>
          {settings.families.includes("valuation") && (
            <Hinted id="uhs-val-freq"><label className="flex items-center gap-1 text-muted-foreground">
              Val freq ≥
              <input type="number" min={0} step={1} value={settings.valuationFreqFloorPerYear}
                onChange={(e) => set("valuationFreqFloorPerYear", parseFloat(e.target.value) || 0)}
                className="w-12 bg-background border border-border rounded px-1 py-0.5 text-[11px]" data-testid="uhs-val-freq" />
            </label></Hinted>
          )}
          <Hinted id="uhs-lookback"><label className="flex items-center gap-1 text-muted-foreground">
            Lookback
            <input type="number" min={1} step={1} value={settings.firingLookbackBars}
              onChange={(e) => set("firingLookbackBars", Math.max(1, Math.round(parseFloat(e.target.value) || 1)))}
              className="w-12 bg-background border border-border rounded px-1 py-0.5 text-[11px]" data-testid="uhs-lookback" />
          </label></Hinted>
          <label className="flex items-center gap-1 text-muted-foreground">
            As of
            <Hinted id="uhs-asof" span><DateInput className="h-6 w-28 text-[11px] px-1" value={settings.asOf ?? ""} onChange={(v) => set("asOf", (v || undefined) as any)} data-testid="uhs-asof" /></Hinted>
            {settings.asOf && (<Hinted id="uhs-asof-clear"><button type="button" className="text-[10px] hover:text-foreground" onClick={() => set("asOf", undefined as any)} data-testid="uhs-asof-clear">Latest</button></Hinted>)}
          </label>
          {signalHandoff && (
            <span className="inline-flex items-center gap-1 text-[10px] px-2 py-0.5 rounded border border-primary/40 bg-primary/10 text-primary" data-testid="uhs-handoff-chip"
              title={`Signals set from ${signalHandoff.from}: ${signalHandoff.labels.join(", ")}. Run to backtest them over this page's universe.`}>
              from {signalHandoff.from}: {signalHandoff.labels.length === 1 ? signalHandoff.labels[0] : `${signalHandoff.labels.length} signals`}
              <Hinted id="uhs-handoff-undo"><button type="button" className="underline hover:text-foreground" data-testid="uhs-handoff-undo"
                onClick={() => { const prev = signalHandoff.prev; setSettings((s) => ({ ...s, enabledSignalIds: prev.ids, families: prev.families })); setSignalHandoff(null); }}>
                undo
              </button></Hinted>
              <Hinted id="uhs-handoff-dismiss"><button type="button" className="hover:text-foreground" onClick={() => setSignalHandoff(null)} aria-label="Dismiss" data-testid="uhs-handoff-dismiss">×</button></Hinted>
            </span>
          )}
          <div className="relative flex items-center gap-1">
            <Hinted id="uhs-signals-toggle"><button
              type="button"
              onClick={() => setSignalPickerOpen((o) => !o)}
              data-testid="uhs-signals-toggle"
              className="text-[10px] font-mono px-2 py-0.5 rounded border border-border text-muted-foreground hover:text-foreground"
            >
              Signals ({resolvedSettings.enabledSignalIds.length}/{UNIVERSAL_SIGNAL_CATALOG.length})
            </button></Hinted>
            <HintExplainer id="uhs-signals-toggle" />
            {signalPickerOpen && (
              <div className="absolute left-0 top-full mt-1 z-30 bg-card border border-border rounded shadow-lg p-2 w-[340px] max-h-[380px] overflow-auto text-[11px]" data-testid="uhs-signals-popover">
                <div className="flex items-center justify-between mb-1">
                  <span className="font-bold text-[10px] uppercase tracking-wider text-muted-foreground">Signals in sweep</span>
                  {/* [] means "use defaultEnabledSignalIds()" (resolvedSettings) —
                      this is the intended reset, not a no-op. */}
                  <Hinted id="uhs-signals-reset"><button type="button" className="text-[10px] text-muted-foreground hover:text-foreground"
                    onClick={() => set("enabledSignalIds", [])} data-testid="uhs-signals-reset">
                    Reset to defaults
                  </button></Hinted>
                </div>
                {(Object.keys(FAMILY_LABELS) as SignalFamily[]).map((f) => {
                  const sigs = UNIVERSAL_SIGNAL_CATALOG.filter((s) => s.family === f);
                  if (sigs.length === 0) return null;
                  return (
                    <div key={f} className="mb-1.5">
                      <div className="text-[10px] font-bold text-muted-foreground">{FAMILY_LABELS[f]}</div>
                      {sigs.map((s) => {
                        const on = resolvedSettings.enabledSignalIds.includes(s.id);
                        return (
                          <Fragment key={s.id}>
                          <Hinted id="uhs-signal" side="right"><label className="flex items-center gap-1.5 py-0.5 cursor-pointer hover:text-foreground">
                            <input
                              type="checkbox"
                              checked={on}
                              data-testid={`uhs-signal-${s.id}`}
                              onChange={() => {
                                const cur = new Set(resolvedSettings.enabledSignalIds);
                                if (cur.has(s.id)) cur.delete(s.id); else cur.add(s.id);
                                set("enabledSignalIds", [...cur]);
                              }}
                            />
                            <span>{s.label}</span>
                            {s.costly && <span className="text-[9px] text-yellow-700 dark:text-yellow-500">(slow)</span>}
                            <span className="ml-auto text-[9px] text-muted-foreground">
                              {s.paramPresets.length}×{s.directions.length}
                            </span>
                          </label></Hinted>
                          {s.id === VAL_ANY_ID && (
                            // The metric "Valuation z (any metric)" runs on; the default is
                            // stored as "unset" so existing scope hashes don't move.
                            <div className="flex items-center gap-1.5 pl-5 pb-0.5 text-[10px] text-muted-foreground">
                              <span>Metric</span>
                              <Hinted id="uhs-val-any-metric" side="right"><span className="inline-flex">
                                <MetricPicker
                                  value={settings.valAnyMetric || VAL_ANY_DEFAULT_METRIC}
                                  onChange={(m) => set("valAnyMetric", m && m !== VAL_ANY_DEFAULT_METRIC ? m : undefined)}
                                  frontCategories={VALUATION_CATEGORIES}
                                  dense
                                  disabled={isRunning}
                                  testId="uhs-val-any-metric"
                                  triggerClassName="h-6 text-[10px] font-mono min-w-[140px]"
                                />
                              </span></Hinted>
                              <span title="Which way counts as cheap for this metric: long fires when it is cheap vs its own 252-bar history, short when rich.">
                                {getRerateMetric(settings.valAnyMetric || VAL_ANY_DEFAULT_METRIC).lowIsCheap ? "low = cheap" : "high = cheap"}
                              </span>
                            </div>
                          )}
                          </Fragment>
                        );
                      })}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
          {settings.mode !== "single" && (
            <>
              <Hinted id="uhs-pair-source"><label className="flex items-center gap-1 text-muted-foreground">
                Pairs from
                <select value={settings.pairSource} onChange={(e) => set("pairSource", e.target.value as SweepSettings["pairSource"])}
                  className="bg-background border border-border rounded px-1 py-0.5 text-[11px]" data-testid="uhs-pair-source">
                  <option value="cohort">Cohort</option>
                  <option value="cointegration">Cointegrated</option>
                </select>
              </label></Hinted>
              <HintExplainer id="uhs-pair-source" />
              <Hinted id="uhs-max-pairs"><label className="flex items-center gap-1 text-muted-foreground">
                Max pairs
                <input type="number" min={1} value={universeMode === "global" ? settings.maxPairsGlobal ?? "" : settings.maxPairs}
                  placeholder={universeMode === "global" ? "All" : undefined}
                  onChange={(e) => {
                    const v = parseInt(e.target.value, 10);
                    if (universeMode === "global") set("maxPairsGlobal", Number.isFinite(v) && v > 0 ? v : null);
                    else if (Number.isFinite(v) && v > 0) set("maxPairs", v);
                  }}
                  className="w-16 bg-background border border-border rounded px-1 py-0.5 text-[11px] font-mono" data-testid="uhs-max-pairs" />
              </label></Hinted>
              {settings.pairSource === "cohort" && (universeMode === "basket" ? (
                <Hinted id="uhs-pair-cohort-basket"><span className="text-muted-foreground" data-testid="uhs-pair-cohort-basket">
                  Pair cohort: all basket pairs
                </span></Hinted>
              ) : (
                <Hinted id="uhs-pair-cohort"><label className="flex items-center gap-1 text-muted-foreground">
                  Pair cohort
                  <select value={settings.pairCohortDim} onChange={(e) => set("pairCohortDim", e.target.value as SweepSettings["pairCohortDim"])}
                    className="bg-background border border-border rounded px-1 py-0.5 text-[11px]" data-testid="uhs-pair-cohort">
                    {([...PEER_GROUP_KEYS, "none"] as const).map((d) => <option key={d} value={d}>{d === "none" ? "all (no cohort)" : classTax.label(d)}</option>)}
                  </select>
                </label></Hinted>
              ))}
            </>
          )}

          {/* Saved screens — one-click full-config recall */}
          <div className="relative" ref={screensRef}>
            <Hinted id="uhs-screens"><button
              type="button"
              onClick={() => setScreensOpen((v) => !v)}
              data-testid="uhs-screens"
              className="inline-flex items-center gap-1 px-2 py-1 rounded text-[11px] border border-border text-muted-foreground hover:text-foreground"
            >
              <Bookmark className="w-3 h-3" />
              Screens{savedScreens.length ? ` (${savedScreens.length})` : ""}
            </button></Hinted>
            {screensOpen && (
              <div className="absolute right-0 z-50 mt-1 w-72 rounded-md border border-border bg-popover shadow-lg p-2 space-y-1.5" data-testid="uhs-screens-panel">
                <div className="flex items-center gap-1">
                  <Hinted id="uhs-screen-name"><input
                    value={screenName}
                    onChange={(e) => setScreenName(e.target.value)}
                    onKeyDown={(e) => { if (e.key === "Enter") saveScreen(); }}
                    placeholder="Screen name…"
                    className="flex-1 h-6 px-1.5 text-[11px] bg-background border border-border rounded focus:outline-none focus:ring-1 focus:ring-primary"
                    data-testid="uhs-screen-name"
                  /></Hinted>
                  <Hinted id="uhs-screen-save"><button
                    type="button"
                    onClick={saveScreen}
                    className="h-6 px-2 text-[10px] rounded border border-border hover:bg-accent"
                    data-testid="uhs-screen-save"
                  >
                    Save
                  </button></Hinted>
                </div>
                {savedScreens.length === 0 ? (
                  <div className="text-[9px] text-muted-foreground leading-snug">
                    Saves the whole configuration — universe scope, every filter, signal families,
                    thresholds, horizon. Apply restores it all in one click.
                  </div>
                ) : (
                  <div className="space-y-0.5 max-h-56 overflow-y-auto">
                    {savedScreens.map((s) => (
                      <div key={s.id} className="flex flex-wrap items-center gap-1 px-1 py-0.5 rounded hover:bg-accent group text-[11px]">
                        <Hinted id="uhs-screen-apply" className="flex-1 min-w-0" span hint={{ ...UHS_HINTS["uhs-screen-apply"], read: `${s.universeMode} · ${s.settings?.mode ?? ""} · ${(s.settings?.families ?? []).join("/")}` }}><button
                          type="button"
                          className="flex-1 min-w-0 text-left [overflow-wrap:anywhere] hover:text-primary font-mono"
                          onClick={() => (isTemplateUniverse(s.universe) ? setChoosingScreen((c) => (c === s.id ? null : s.id)) : applyScreen(s))}
                          data-testid={`uhs-screen-apply-${s.name.replace(/\s+/g, "-")}`}
                        >
                          {s.name}{isTemplateUniverse(s.universe) ? <span className="text-muted-foreground"> · {s.universe.tickers.length} names</span> : null}
                        </button></Hinted>
                        {choosingScreen === s.id && isTemplateUniverse(s.universe) && (
                          <span className="flex items-center gap-1 shrink-0">
                            <button
                              type="button"
                              className="h-5 px-1.5 text-[9px] rounded border border-border hover:bg-accent"
                              onClick={() => applyScreen(s, "live")}
                              title="Rebuild the universe from the saved scope / filters, picking up names added or removed since."
                              data-testid="uhs-screen-apply-live"
                            >
                              As defined (live)
                            </button>
                            <button
                              type="button"
                              className="h-5 px-1.5 text-[9px] rounded border border-border hover:bg-accent"
                              onClick={() => applyScreen(s, "exact")}
                              title="Run on exactly the tickers this screen ran on when saved."
                              data-testid="uhs-screen-apply-exact"
                            >
                              Exact saved list ({s.universe.tickers.length})
                            </button>
                          </span>
                        )}
                        <Hinted id="uhs-screen-delete"><button
                          type="button"
                          className="opacity-0 group-hover:opacity-100 p-0.5 text-destructive"
                          onClick={() => deleteScreen(s.id)}
                          data-testid={`uhs-screen-delete-${s.name.replace(/\s+/g, "-")}`}
                        >
                          ×
                        </button></Hinted>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>

          <Hinted id="uhs-run"><button
            type="button"
            onClick={busy ? () => { cancelRef.current = true; } : handleRun}
            data-testid="uhs-run"
            className={`inline-flex items-center gap-1 px-3 py-1 rounded text-[11px] font-bold border ${
              busy
                ? "border-destructive/50 text-destructive"
                : "bg-primary text-primary-foreground border-primary hover:opacity-90"
            }`}
          >
            {busy ? <><Loader2 className="w-3 h-3 animate-spin" /> Cancel</> : <><Play className="w-3 h-3" /> Run</>}
          </button></Hinted>
          {rows.length > 0 && !busy && (
            <Hinted id="uhs-refresh-firing"><button
              type="button"
              onClick={handleRefreshFiring}
              data-testid="uhs-refresh-firing"
              className="text-[10px] px-2 py-0.5 rounded border border-border text-muted-foreground hover:text-foreground"
            >
              Refresh firing status
            </button></Hinted>
          )}
          {rows.length > 0 && !busy && (
            <AlertMeButton
              screenId="universal-screener"
              route="/universal-screener"
              defaultName={`Universal · ${cf.apply(rows).length} setups${cf.active.length ? " (filtered)" : ""}`}
              getSpec={() => {
                const lib = cf.apply(rows);
                // The rows' own build settings (bar mode etc.), as Refresh uses.
                const built = rowsSettings();
                if (lib.length === 0) return { error: "No qualified setups in view — run the sweep (or loosen the column filters)." };
                if (settings.asOf || built.asOf) return { error: "Clear the as-of date first — a nightly alert runs on each night's data." };
                if (lib.length > 10000) return { error: `${lib.length} setups in view — narrow it to ≤ 10,000 with column filters first.` };
                return {
                  spec: {
                    // Slim library: the fields refreshFiringStatus re-detects from + labels.
                    rows: lib.map((r) => ({ ...r, allHorizons: [], recentSignalDates: [] })),
                    settings: built,
                  },
                  summary: `Every night: re-detect ${lib.length} qualified setup${lib.length === 1 ? "" : "s"} across ${new Set(lib.map((r) => r.subject)).size} subjects on ${built.barMode ?? "daily"} bars and report each new firing (within ${built.firingLookbackBars} bars).`,
                };
              }}
              testIdPrefix="uhs-alert"
            />
          )}
        </div>

        {busy && (
          <div className="flex items-center gap-2 text-[10px] text-muted-foreground" data-testid="uhs-progress">
            <div className="flex-1 h-1.5 bg-border rounded overflow-hidden max-w-[400px]">
              <div
                className="h-full bg-primary transition-all"
                style={{ width: progress.total > 0 ? `${(100 * progress.done) / progress.total}%` : "0%" }}
              />
            </div>
            <span className="font-mono">
              {progress.done}/{progress.total}{progress.subject ? ` · ${progress.subject}` : ""}
            </span>
          </div>
        )}
        {errorMsg && <div className="text-[11px] text-destructive">{errorMsg}</div>}
      </div>

      {/* View toggle + results */}
      <div className="flex items-center gap-2 px-3 py-1.5 border-b border-border text-[11px] flex-shrink-0">
        <div className="flex items-center rounded border border-border overflow-hidden">
          <Hinted id="uhs-view-firing"><button type="button" onClick={() => setView("firing")} data-testid="uhs-view-firing"
            className={`px-2 py-0.5 text-[10px] font-mono ${view === "firing" ? "bg-primary/20 text-primary" : "text-muted-foreground hover:text-foreground"}`}>
            Firing now ({firingCount})
          </button></Hinted>
          <Hinted id="uhs-view-library"><button type="button" onClick={() => setView("library")} data-testid="uhs-view-library"
            className={`px-2 py-0.5 text-[10px] font-mono ${view === "library" ? "bg-primary/20 text-primary" : "text-muted-foreground hover:text-foreground"}`}>
            Full library ({rows.length})
          </button></Hinted>
          <Hinted id="uhs-view-rank"><button type="button" onClick={() => setView("rank")} data-testid="uhs-view-rank"
            className={`px-2 py-0.5 text-[10px] font-mono ${view === "rank" ? "bg-primary/20 text-primary" : "text-muted-foreground hover:text-foreground"}`}>
            Live Signal Rank
          </button></Hinted>
        </div>
        {lastRunAt && (
          <Hinted id="uhs-staleness"><span className="text-[10px] text-muted-foreground" data-testid="uhs-staleness">
            Library built {formatMoment(lastRunAt, tv)}
            {refreshedAt && ` · firing refreshed ${formatMoment(refreshedAt, tv)}`}
            {loadedScopeDesc && ` · ${loadedScopeDesc}`}
            {/* The bars the library was built on (its labels like "252d" count those bars). */}
            {(() => { const b = rowsSettings().barMode ?? "daily"; return b !== "daily" ? ` · ${b} bars` : ""; })()}
          </span></Hinted>
        )}
        {rows.length > 0 && loadedScopeHash && loadedScopeHash !== scopeHash && !busy && (
          <Hinted id="uhs-scope-mismatch"><span className="text-[10px] text-yellow-700 dark:text-yellow-500" data-testid="uhs-scope-mismatch">
            Current scope/settings differ from the cached library — Run to rebuild.
          </span></Hinted>
        )}
      </div>

      {view === "rank" && <SignalRankPanel tickers={universeTickers} minYears={settings.minYearsData} enabledSignalIds={resolvedSettings.enabledSignalIds} sweepBarMode={settings.barMode ?? "daily"} />}
      {view !== "rank" && <>
      <ColumnFilterBar cf={cf} shown={filteredRows.length} total={baseRows.length} className="flex-shrink-0 px-3 py-1 border-b border-border bg-card/60" />
      <div className="flex-1 overflow-auto" ref={win.scrollRef}>
        {baseRows.length === 0 ? (
          <div className="flex items-center justify-center h-full text-sm text-muted-foreground px-6 text-center">
            {rows.length === 0
              ? "Run a sweep to build the qualified-setup library."
              : view === "firing"
                ? "No qualified setups are firing within the lookback window. Switch to Full library to see everything."
                : "No rows."}
          </div>
        ) : (
          <table className="w-full text-[11px] font-mono border-collapse" data-testid="uhs-results-table">
            <thead className="sticky top-0 bg-card z-20 [&_th]:bg-card">
              <tr className="text-muted-foreground text-[10px] border-b border-border">
                <th className="text-left py-1 px-2 align-bottom" data-testid="uhs-col-subject">{uhsTh("subject", "left")}</th>
                <th className="text-left py-1 pr-2 align-bottom" data-testid="uhs-col-family">{uhsTh("family", "left")}</th>
                <th className="text-left py-1 pr-2 align-bottom" data-testid="uhs-col-signal">{uhsTh("signal", "left")}</th>
                <th className="text-left py-1 pr-2 align-bottom" data-testid="uhs-col-direction">{uhsTh("direction", "left")}</th>
                <th className="text-right py-1 pr-2 align-bottom" data-testid="uhs-col-hit">{uhsTh("hitRate", "right")}</th>
                <th className="text-right py-1 pr-2 align-bottom" data-testid="uhs-col-win">{uhsTh("winRate", "right")}</th>
                <th className="text-right py-1 pr-2 align-bottom" data-testid="uhs-col-avg">{uhsTh("avgReturn", "right")}</th>
                <th className="text-right py-1 pr-2 align-bottom" data-testid="uhs-col-med">{uhsTh("medianReturn", "right")}</th>
                <th className="text-right py-1 pr-2 align-bottom" data-testid="uhs-col-occ">{uhsTh("occurrences", "right")}</th>
                <th className="text-right py-1 pr-2 align-bottom" data-testid="uhs-col-freq">{uhsTh("freqPerYear", "right")}</th>
                <th className="text-right py-1 pr-2 align-bottom" data-testid="uhs-col-last">{uhsTh("lastSignalDate", "right")}</th>
                <th className="text-center py-1 pr-2 align-bottom" data-testid="uhs-col-firing">{uhsTh("firing", "center")}</th>
                <th className="text-right py-1 pr-2">Actions</th>
              </tr>
            </thead>
            <tbody ref={win.bodyRef}>
              {win.padTop > 0 && <tr data-spacer aria-hidden="true" style={{ height: win.padTop }}><td colSpan={13} /></tr>}
              {visibleRows.slice(win.first, win.last).map((r) => {
                const expanded = expandedKey === r.key;
                return (
                  <Fragment key={r.key}>
                    <tr
                      className="border-b border-border/40 hover:bg-card/60 cursor-pointer"
                      onClick={() => setExpandedKey(expanded ? null : r.key)}
                      data-testid={`uhs-row-${r.key}`}
                    >
                      <td className="py-0.5 px-2 font-bold whitespace-nowrap">
                        <span className="inline-flex items-center gap-1">
                          {expanded ? <ChevronDown className="w-3 h-3" /> : <ChevronRight className="w-3 h-3" />}
                          {r.subject}
                          <OpenInChartsButton ticker={chartSymbolOf(r)} source="Universal Screener" testId={`uhs-open-charts-${r.subject}`} className="ml-0.5" />
                          {r.subject.split("/").some((leg) => priceOnly.has(leg)) && <PriceOnlyBadge />}
                          {r.subject.split("/").map((leg) => (
                            <Fragment key={leg}>
                              <SeasonalChip ticker={leg} status={seasonal.statusFor(leg)} />
                              <ValuationChip ticker={leg} status={valuation.statusFor(leg)} />
                              <CrowdingChip ticker={leg} status={crowding.statusFor(leg)} />
                              <EarningsChip ticker={leg} status={earnings.statusFor(leg)} />
                            </Fragment>
                          ))}
                        </span>
                      </td>
                      <td className="py-0.5 pr-2 text-muted-foreground">{FAMILY_LABELS[r.family]}</td>
                      <td className="py-0.5 pr-2 whitespace-nowrap">{r.signalLabel}{r.source && <span className="text-amber-300" data-testid="uhs-row-source"> · on {r.source}</span>} <span className="text-muted-foreground">{r.paramsLabel}</span></td>
                      <td className={`py-0.5 pr-2 ${r.direction === "long" ? "text-green-400" : "text-red-400"}`}>{r.direction}</td>
                      <td className={`text-right py-0.5 pr-2 font-bold ${hitRateColorClass(r.hitRate)}`}>{formatHitRate(r.hitRate)}</td>
                      <td className={`text-right py-0.5 pr-2 ${hitRateColorClass(r.winRate)}`}>{formatHitRate(r.winRate)}</td>
                      <td className={`text-right py-0.5 pr-2 ${retColor(r.avgReturn)}`}>{fmtPct(r.avgReturn)}</td>
                      <td className={`text-right py-0.5 pr-2 ${retColor(r.medianReturn)}`}>{fmtPct(r.medianReturn)}</td>
                      <td className="text-right py-0.5 pr-2">{r.occurrences}</td>
                      <td className="text-right py-0.5 pr-2">{r.freqPerYear.toFixed(1)}</td>
                      <td className="text-right py-0.5 pr-2 whitespace-nowrap">{r.lastSignalDate ?? "—"}</td>
                      <td className="text-center py-0.5 pr-2">
                        {r.firingNow ? (
                          <span className="inline-flex items-center gap-0.5 text-[10px] px-1.5 rounded bg-primary/15 text-primary border border-primary/40" data-testid="uhs-firing-badge">
                            <Flame className="w-2.5 h-2.5" /> ON
                          </span>
                        ) : (
                          <span className="text-muted-foreground text-[10px]">
                            {r.lastSignalBarsAgo != null ? `${r.lastSignalBarsAgo}b ago` : "—"}
                          </span>
                        )}
                      </td>
                      <td className="text-right py-0.5 pr-2 whitespace-nowrap" onClick={(e) => e.stopPropagation()}>
                        {(r.mode === "single" || (r.mode === "pair" && splitPairSymbol(r.subject))) && (
                          <Hinted id="uhs-chart" side="left"><button type="button" onClick={() => openOnChart(r)}
                            className="text-muted-foreground hover:text-primary p-0.5" data-testid={`uhs-chart-${r.key}`}>
                            <LineChart className="w-3.5 h-3.5" />
                          </button></Hinted>
                        )}
                        {(r.mode === "single" || (r.mode === "pair" && splitPairSymbol(r.subject))) && (
                          <CreateAlertButton prefill={universalSetupPrefill(r, rowsSettings().barMode ?? "daily")} className="p-0.5" testId={`uhs-create-alert-${r.key}`} />
                        )}
                        {OPTIMIZER_ROUTE_BY_SIGNAL.has(r.signalId) && (
                          <Hinted id="uhs-refine" side="left" hint={{ ...UHS_HINTS["uhs-refine"], read: `Opens ${OPTIMIZER_ROUTE_BY_SIGNAL.get(r.signalId)}.` }}><button
                            type="button"
                            data-testid={`uhs-refine-${r.key}`}
                            onClick={() => navigate(OPTIMIZER_ROUTE_BY_SIGNAL.get(r.signalId)!)}
                            className="text-muted-foreground hover:text-primary p-0.5"
                          >
                            <ExternalLink className="w-3.5 h-3.5" />
                          </button></Hinted>
                        )}
                      </td>
                    </tr>
                    {expanded && (
                      <tr className="border-b border-border/40 bg-card/40">
                        <td colSpan={13} className="py-1.5 px-8">
                          <table className="text-[10px] font-mono">
                            <thead>
                              <tr className="text-muted-foreground">
                                <th className="text-left pr-4">Horizon</th>
                                {r.allHorizons.map((h) => <th key={h.horizon} className="text-right pr-4">{h.horizon}</th>)}
                              </tr>
                            </thead>
                            <tbody>
                              <tr>
                                <td className="text-muted-foreground pr-4"><Hinted id={UHS_EXPANDED_ROWS.hit.hintId} span><span>{UHS_EXPANDED_ROWS.hit.label}</span></Hinted></td>
                                {r.allHorizons.map((h) => (
                                  <td key={h.horizon} className={`text-right pr-4 ${hitRateColorClass(h.hitRate)}`}>{formatHitRate(h.hitRate)}</td>
                                ))}
                              </tr>
                              <tr>
                                <td className="text-muted-foreground pr-4"><Hinted id={UHS_EXPANDED_ROWS.avg.hintId} span><span>{UHS_EXPANDED_ROWS.avg.label}</span></Hinted></td>
                                {r.allHorizons.map((h) => (
                                  <td key={h.horizon} className={`text-right pr-4 ${retColor(h.avgReturn)}`}>{fmtPct(h.avgReturn)}</td>
                                ))}
                              </tr>
                              <tr>
                                <td className="text-muted-foreground pr-4"><Hinted id="uhs-expanded-t" hint={UHS_EXPANDED_ROWS.t.hint} span><span>{UHS_EXPANDED_ROWS.t.label}</span></Hinted></td>
                                {r.allHorizons.map((h) => (
                                  <td key={h.horizon} className="text-right pr-4">{Number.isFinite(h.tStat) ? h.tStat.toFixed(2) : "—"}</td>
                                ))}
                              </tr>
                            </tbody>
                          </table>
                        </td>
                      </tr>
                    )}
                  </Fragment>
                );
              })}
              {win.padBottom > 0 && <tr data-spacer aria-hidden="true" style={{ height: win.padBottom }}><td colSpan={13} /></tr>}
            </tbody>
          </table>
        )}
      </div>
      </>}
    </div>
  );
}
