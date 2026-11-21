// Liquidity Capacity — backs into the $ ADV each position-size tier requires
// given book AUM (GMV), build window, and participation rate, then buckets the
// filtered universe by which tier each name's real 3-month median $ ADV clears.
//
// ADV comes from the server pipeline (POST /api/liquidity/adv → server/adv.ts):
// Yahoo daily close × volume, FX-converted to USD, 63 trading days ≈ 3 months.
// The server cache refreshes daily, so the buckets re-rank every day on load.

import { getClassTaxonomy, visibleLevelsOf } from "@/lib/classTaxonomy";
import { useClassTaxonomy } from "@/lib/classLevels";
import { useEffect, useMemo, useState, useCallback, useRef } from "react";
import { useQuery } from "@tanstack/react-query";
import { apiRequest } from "@/lib/queryClient";
import { fetchWorkbookTickers, type TickerMeta } from "@/lib/fetchWorkbookTickers";
import { navigateToPairs } from "@/lib/navigateToPairs";
import {
  buildLiquidityPairs,
  computePairStats,
  type PairStat,
  type PairLeg,
  type LiquidityPair,
  type CloseSeries,
} from "@/lib/liquidityPairs";
import type { PairGenResult } from "@/lib/liquidityPairs";
import { RealWorkerPool } from "@/lib/realWorkerPool";
import { untilAborted } from "@/lib/sweepPool";
import { useBasketOutsiders } from "@/lib/basketMembers";
import { toListingRow } from "@/lib/scopeListing";
import { PagedRowsBar, usePagedRows } from "@/components/PagedRows";
import { GroupRunButton } from "@/components/GroupRunButton";
import { createSweepPool } from "@/lib/sweepPool";
import { useWorkbookAdv, useBulkAdv, type AdvEntry } from "@/lib/workbookAdv";
import { useUniverse } from "@/lib/universeContext";
import { useGeoFilter } from "@/lib/useGeoFilter";
import { useTableSort, SortHeader } from "@/lib/useTableSort";
import { ColHead } from "@/components/ColHead";
import type { Hint } from "@/lib/hints/types";
import { PS, PSH } from "@/lib/columns/pairStats";
import { useBasketScope, BasketScopeSelect, BasketPriceOnlyNote } from "@/components/BasketScopeSelect";
import { PagePresets } from "@/components/PagePresets";
import { useUniversePin } from "@/lib/universePin";
import { UniversePinBanner } from "@/components/UniversePinBanner";
import { OpenInChartsButton } from "@/components/OpenInChartsButton";
import { usePersistedState } from "@/lib/persistedState";
import { useCollapsedGroups } from "@/lib/useCollapsedGroups";
import { useWorkspaceState } from "@/lib/workspaceState";
import { useWorkspaceTab } from "@/lib/workspaceContext";
import { navigateToTicker } from "@/lib/navigateToTicker";
import { fmtUsdMM } from "@/lib/numericFilter";
import { useColumnFilters, type FilterColumn } from "@/lib/columnFilters";
import { ColumnFilterBar, ColumnFilterButton } from "@/components/ColumnFilter";
import {
  emptyClassFilters,
  applyClassFilters,
  serializeClassFilters,
  deserializeClassFilters,
  type ClassFilters,
} from "@/components/ClassificationFilters";
import { ClassificationFiltersWithSource } from "@/components/ClassificationFiltersWithSource";
import { useGlobalUniverse, type GlobalRecord } from "@/lib/globalUniverse";
import { hasClassFilters as hasClfFilters } from "@/lib/classFilterCore";
import { restoredScopeStart, type ScopeStart } from "@/lib/groupScope";
import {
  DEFAULT_CAPACITY_CONFIG,
  tierThresholds,
  effectiveAdvMM,
  maxPositionPct,
  bucketIndex,
  exitDaysFor,
  type CapacityConfig,
  type AdvBasis,
} from "@/lib/liquidityCapacity";

const ADV_WINDOW = 63; // trading days ≈ 3 months (pair stats; the default $ ADV window)
/** $ ADV windows (frequency plan F3 low). Global mode reads the nightly 63-day job, so it stays on 3M. */
const ADV_WINDOWS: { d: number; label: string }[] = [{ d: 21, label: "1M" }, { d: 63, label: "3M" }, { d: 126, label: "6M" }];
/** A names-table column's label / hint on the chosen $ ADV window ("3M" / 63 sessions → the window). */
const advCol = (c: { label: string; hint: Hint }, win: number, lbl: string): { label: string; hint: Hint } => {
  const sub = (s?: string) => (s == null ? s : s.replace(/ 3M /g, ` ${lbl} `).replace(/\b63 sessions\b/g, `${win} sessions`));
  return { label: sub(c.label)!, hint: { ...c.hint, does: sub(c.hint.does) ?? c.hint.does, ...(c.hint.read ? { read: sub(c.hint.read) } : {}), ...(c.hint.note ? { note: sub(c.hint.note) } : {}) } as Hint };
};

// Pairs table: header + hover + filter label per column (docs/plain-english-headers-plan.md
// §C14; pair stats from lib/columns/pairStats). Keys are the persisted sort/filter keys;
// the CSV keeps its snake_case headers.
const LIQ_PAIR_COLS: Record<string, { label: string; hint: Hint }> = {
  bucket: { label: "Size tier (worse leg)", hint: { does: "Sizing tier cleared by the less liquid leg; shows both tiers when the legs differ." } },
  advA: { label: "Larger leg $ ADV ($M)", hint: { does: "The more liquid leg's daily $ volume on your ADV basis, after the stress haircut." } },
  advB: { label: "Smaller leg $ ADV ($M)", hint: { does: "The less liquid leg's daily $ volume on your ADV basis, after the stress haircut.", read: "This leg usually binds the pair's size." } },
  advRatio: { label: "Liquidity match %", hint: { does: "Smaller ÷ larger leg $ ADV.", read: "100% = perfectly matched liquidity; low = one leg will be much harder to trade." } },
  corr: { label: PS.corr("3M"), hint: { ...PSH.corr(`${ADV_WINDOW} sessions`), note: "— = bars not cached server-side yet." } },
  spreadZ: { label: PS.z("ratio", "3M"), hint: { ...PSH.z("ratio", `${ADV_WINDOW} sessions`), note: "+ = A rich vs B (fade: short A / long B). Sorts by |z|." } },
  pairMaxPosPct: { label: "Max size per leg (% AUM)", hint: { does: "Largest equal-sized position per leg at your build/exit settings, as % of AUM.", read: "The smaller leg's max position binds the pair." } },
  pairMaxPosMM: { label: "Max size per leg ($M)", hint: { does: "The same max position per leg, in $ millions." } },
  pairExitDays: { label: "Days to exit (slower leg)", hint: { does: "Trading days to unwind the pair at your exit participation: the slower leg's days to exit." } },
};
// Names table: header + hover + filter label per column (§C14). Keys are the persisted
// `liqcap` sort / `liquidity-names` filter keys; the CSV keeps its snake_case headers.
// "Size tier" / "Days to exit" here are per name — the pairs table's versions are per pair.
const LIQ_NAME_COLS: Record<string, { label: string; hint: Hint }> = {
  bucket: { label: "Size tier", hint: { does: "Largest sizing tier this name's $ ADV (your ADV basis, after the stress haircut) clears at your build/exit settings.", read: "\"Below floor\" = clears no tier." } },
  medianMM: { label: "Median $ ADV 3M ($M)", hint: { does: `Median daily $ volume over the last ${ADV_WINDOW} sessions (close × volume, USD).`, read: "Resists one-off volume spikes.", note: "Blank = the name is still on the snapshot fallback." } },
  meanMM: { label: "Mean $ ADV 3M ($M)", hint: { does: `Mean daily $ volume over the last ${ADV_WINDOW} sessions (close × volume, USD).`, note: "Global mode: a name the nightly live Yahoo job hasn't reached shows the FactSet snapshot mean instead, tagged \"snap\" (a different source and window). Its size tier and max position use that snapshot too, whatever the ADV basis. Filter on ADV source to see or drop them." } },
  p25MM: { label: "Quiet-day $ ADV 3M ($M)", hint: { does: `25th-percentile daily $ volume over the last ${ADV_WINDOW} sessions.`, read: "What a quiet tape offers: 3 days in 4 trade more than this." } },
  maxPosPct: { label: "Max position (% AUM)", hint: { does: "Largest position this name's $ ADV supports at your build days, participation and exit settings, as % of AUM." } },
  maxPosMM: { label: "Max position ($M)", hint: { does: "The same max position, in dollars (max position % × AUM)." } },
  exitDays: { label: "Days to exit", hint: { does: "Trading days to fully exit a position of this name's size-tier size at your exit participation rate." } },
};
const AUM_CHIPS_MM = [500, 1000, 2000, 3000, 5000];

interface Row {
  ticker: string;
  /** What to render — FactSet regional form for non-US global names whose
   *  primary ticker is an opaque SEDOL-like code. */
  display: string;
  name: string;
  nation: string;
  economy: string;
  sector: string;
  subsector: string;
  industryGroup: string;
  industry: string;
  subindustry: string;
  medianMM: number | null;
  meanMM: number | null;
  p25MM: number | null;
  /** Basis ADV after the stress haircut — what bucketing compares against. */
  effAdvMM: number | null;
  maxPosPct: number | null;
  maxPosMM: number | null;
  /** Best tier index cleared (-1 no data, thresholds.length = below floor). */
  bucket: number;
  /** Days to exit a position at the bucketed tier's size, at exit participation. */
  exitDays: number | null;
  delisted: boolean;
  /** Where the sizing $ ADV came from: live = the 63-day Yahoo figure on your basis; snapshot =
   *  the FactSet snapshot mean (Global names the nightly job hasn't reached); null = none. */
  advSource: "live" | "snapshot" | null;
}

function basisValue(entry: AdvEntry | undefined, basis: AdvBasis): number | null {
  if (!entry) return null;
  const v = basis === "mean" ? entry.advUsdMM
    : basis === "p25" ? entry.p25UsdMM
    : entry.medianUsdMM;
  return v == null || !Number.isFinite(v) ? null : v;
}

/** Merge a stored (possibly partial / stale-shaped) config over the defaults. */
function sanitizeConfig(raw: any): CapacityConfig {
  const d = DEFAULT_CAPACITY_CONFIG;
  if (!raw || typeof raw !== "object") return d;
  const num = (v: any, fallback: number) => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : fallback);
  const tiers = Array.isArray(raw.tiers)
    ? raw.tiers
        .filter((t: any) => t && typeof t.label === "string" && Number.isFinite(t.pct) && t.pct > 0)
        .slice(0, 6)
        .map((t: any) => ({ label: t.label.slice(0, 20), pct: t.pct }))
    : d.tiers;
  return {
    aumMM: num(raw.aumMM, d.aumMM),
    tiers: tiers.length > 0 ? tiers : d.tiers,
    buildDays: num(raw.buildDays, d.buildDays) || d.buildDays,
    participationPct: num(raw.participationPct, d.participationPct) || d.participationPct,
    sizeForExit: typeof raw.sizeForExit === "boolean" ? raw.sizeForExit : d.sizeForExit,
    exitDays: num(raw.exitDays, d.exitDays) || d.exitDays,
    exitParticipationPct: num(raw.exitParticipationPct, d.exitParticipationPct) || d.exitParticipationPct,
    stressHaircutPct: Math.min(num(raw.stressHaircutPct, d.stressHaircutPct), 90),
    advBasis: raw.advBasis === "mean" || raw.advBasis === "p25" || raw.advBasis === "median" ? raw.advBasis : d.advBasis,
  };
}

const fmtDays = (d: number | null): string => (d == null ? "—" : d >= 10 ? d.toFixed(0) : d.toFixed(1));

// ── Pairs view config ────────────────────────────────────────────────────────
// Names-view grouping: ADV bucket, a classification level, or none.
type LiqClassGroup = "economy" | "sector" | "subsector" | "industryGroup" | "industry" | "subindustry";
type LiqGroupBy = "bucket" | LiqClassGroup | "flat";
const LIQ_CLASS_GROUPS: LiqClassGroup[] = ["economy", "sector", "subsector", "industryGroup", "industry", "subindustry"];
const isLiqGroupBy = (g: unknown): g is LiqGroupBy => g === "bucket" || g === "flat" || LIQ_CLASS_GROUPS.includes(g as LiqClassGroup);

type PairLevel = "economy" | "sector" | "subsector" | "industryGroup" | "industry" | "subindustry";
const PAIR_LEVELS: Array<{ value: PairLevel; label: string }> = [
  { value: "subindustry", label: "Subindustry" },
  { value: "industry", label: "Industry" },
  { value: "industryGroup", label: "Industry Group" },
  { value: "subsector", label: "Subsector" },
  { value: "sector", label: "Sector" },
  { value: "economy", label: "Economy" },
];

interface PairCfg {
  level: PairLevel;
  sameBucketOnly: boolean;
  /** Smaller leg's ADV must be ≥ this % of the larger leg's. */
  minAdvRatioPct: number;
  /** Highest tier index allowed (99 = any bucketed name). */
  maxTier: number;
}
const DEFAULT_PAIR_CFG: PairCfg = { level: "subindustry", sameBucketOnly: true, minAdvRatioPct: 50, maxTier: 99 };

function sanitizePairCfg(raw: any): PairCfg {
  const d = DEFAULT_PAIR_CFG;
  if (!raw || typeof raw !== "object") return d;
  return {
    level: PAIR_LEVELS.some((l) => l.value === raw.level) ? raw.level : d.level,
    sameBucketOnly: typeof raw.sameBucketOnly === "boolean" ? raw.sameBucketOnly : d.sameBucketOnly,
    minAdvRatioPct: Number.isFinite(raw.minAdvRatioPct) && raw.minAdvRatioPct >= 0 && raw.minAdvRatioPct <= 100 ? raw.minAdvRatioPct : d.minAdvRatioPct,
    maxTier: Number.isFinite(raw.maxTier) && raw.maxTier >= 0 ? Math.floor(raw.maxTier) : d.maxTier,
  };
}

// /api/yahoo-prices/closes answers up to 250 symbols a call.
const CLOSES_PAGE = 200;

const fmtCorr = (c: number | null | undefined): string => (c == null ? "—" : c.toFixed(2));

// Nightly-refresh timestamp arrives as UTC ISO; show it in local 12-hour time.
const fmtRefreshTime = (iso: string): string => {
  const d = new Date(iso);
  if (isNaN(d.getTime())) return iso;
  return d.toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit", hour12: true });
};

export default function LiquidityCapacity() {
  const { universeTickers } = useUniverse();
  const [allTickers, setAllTickers] = useState<TickerMeta[]>([]);
  useEffect(() => { fetchWorkbookTickers().then(setAllTickers).catch(() => {}); }, []);

  // ── Universe source: REIT workbook (live Yahoo median ADV) vs the ~9.4k-name
  // global FactSet snapshot (baked mean $ ADV, US + international).
  const [source, setSource] = usePersistedState<"workbook" | "global">("reit-viz:liquidity-capacity:source-v1", "workbook");
  // Blank start on Global (docs/global-blank-start-plan.md). Defaults to "all" so a
  // saved Global source reopens as it showed; clicking Global sets Blank.
  const [scopeStart, setScopeStart] = usePersistedState<ScopeStart>("reit-viz:liquidity-capacity:start-v1", "all");
  const global = useGlobalUniverse();
  const isGlobal = source === "global";
  // $ ADV window (trading days): 1M / 3M / 6M; Global = the nightly 63-day job only.
  const [advWindow, setAdvWindow] = useState<number>(ADV_WINDOW);
  const advWin = isGlobal ? ADV_WINDOW : advWindow;
  const advLbl = ADV_WINDOWS.find((w) => w.d === advWin)?.label ?? `${advWin}d`;
  const nameCol = (k: string) => (k === "medianMM" || k === "meanMM" || k === "p25MM" ? advCol(LIQ_NAME_COLS[k], advWin, advLbl) : LIQ_NAME_COLS[k]);

  // ── Scoping: universe → classification/search/manual → geo → basket
  const [classFilters, setClassFilters] = useState<ClassFilters>(emptyClassFilters);
  const [search, setSearch] = useState("");
  const [manualTickers, setManualTickers] = useState<Set<string>>(new Set());
  const universeNarrowed = useMemo(
    () => (universeTickers ? allTickers.filter((t) => universeTickers.has(t.ticker)) : allTickers),
    [allTickers, universeTickers],
  );
  const basePool = useMemo<any[]>(
    () => (isGlobal ? global.metas : universeNarrowed),
    [isGlobal, global.metas, universeNarrowed],
  );
  const geo = useGeoFilter(basePool, "liqcap-geo");
  const basketScope = useBasketScope("reit-viz:basket-scope:liquidity-capacity");
  const universePin = useUniversePin();
  const filteredPool = useMemo(
    () => geo.filterByGeo(applyClassFilters(basePool, classFilters, search, manualTickers, { blank: isGlobal && scopeStart === "blank" && !basketScope.members, geoActive: geo.hasActiveGeo }))
      // A basket may hold row ids or listings, so a global row matches on either.
      .filter((t: any) => basketScope.inScope(t.ticker) || (isGlobal && !!t.fdsTicker && basketScope.inScope(t.fdsTicker))),
    [basePool, classFilters, search, manualTickers, geo.filterByGeo, geo.hasActiveGeo, basketScope.members, isGlobal, scopeStart],
  );

  // Manual adds may be off-universe Yahoo symbols — include them even when the
  // pool has no row for them (the server ADV pipeline covers any symbol).
  // Basket members outside the pool stay in the run too, by their listing.
  const basketOutside = useBasketOutsiders(basketScope.members, allTickers, basePool);
  const basketExtras = useMemo(
    () => geo.filterByGeo(applyClassFilters(basketOutside as any[], classFilters, search, new Set())).map(toListingRow),
    [basketOutside, classFilters, search, geo.filterByGeo],
  );
  const offUniverseRow = (up: string) => ({ ticker: up, name: up, economy: "", sector: "(off-universe)", subsector: "", industryGroup: "", industry: "", subindustry: "", metrics: [] } as any);
  const livePoolMeta = useMemo(() => {
    const byTicker = new Map([...filteredPool, ...basketExtras].map((t: any) => [String(t.ticker).toUpperCase(), t]));
    for (const m of manualTickers) {
      const up = m.toUpperCase();
      if (!byTicker.has(up)) {
        byTicker.set(up, offUniverseRow(up));
      }
    }
    return Array.from(byTicker.values());
  }, [filteredPool, basketExtras, manualTickers]);
  // Broadest pool (source rows + basket outsiders + typed off-universe names) for
  // a template's exact saved list (lib/universePin).
  const allPoolMeta = useMemo(() => {
    const byTicker = new Map([...basePool, ...basketOutside.map(toListingRow)].map((t: any) => [String(t.ticker).toUpperCase(), t]));
    for (const m of manualTickers) {
      const up = m.toUpperCase();
      if (!byTicker.has(up)) byTicker.set(up, offUniverseRow(up));
    }
    return Array.from(byTicker.values());
  }, [basePool, basketOutside, manualTickers]);
  const poolMeta = useMemo(
    () => (universePin.exact ? universePin.pick(allPoolMeta, (t: any) => t.ticker) : livePoolMeta),
    [universePin.exact, universePin.pick, allPoolMeta, livePoolMeta],
  );
  const liveTickers = useMemo(() => livePoolMeta.map((t: any) => String(t.ticker)), [livePoolMeta]);
  const poolTickers = useMemo(() => allPoolMeta.map((t: any) => String(t.ticker)), [allPoolMeta]);

  // ── Config (sticky across visits)
  const [storedCfg, setStoredCfg] = usePersistedState<CapacityConfig>(
    "reit-viz:liquidity-capacity:config-v1",
    DEFAULT_CAPACITY_CONFIG,
  );
  const cfg = useMemo(() => sanitizeConfig(storedCfg), [storedCfg]);
  const patchCfg = useCallback(
    (patch: Partial<CapacityConfig>) => setStoredCfg((prev) => ({ ...sanitizeConfig(prev), ...patch })),
    [setStoredCfg],
  );
  const classTax = useClassTaxonomy();
  const [groupBy, setGroupBy] = usePersistedState<LiqGroupBy>("reit-viz:liquidity-capacity:group-v1", "bucket");

  // ── Per-column filters (lib/columnFilters). Declared ahead of the workspace
  // serializer so it can carry them; keys match the SortHeader keys.
  // Bucket label for the "cat" filter — same naming as bucketName() below.
  const filterBucketLabel = useMemo(() => {
    const th = tierThresholds(cfg);
    return (b: number): string | null => (b === -1 ? null : b === th.length ? "Below floor" : th[b]?.tier.label ?? null);
  }, [cfg]);
  const nameFilterColumns = useMemo<FilterColumn<Row>[]>(() => [
    { key: "ticker", type: "text", label: "Ticker", get: (r) => r.display },
    { key: "name", type: "text", label: "Name", get: (r) => r.name },
    ...(isGlobal ? [{ key: "nation", type: "cat", label: "Country", get: (r: Row) => r.nation || null } as FilterColumn<Row>] : []),
    { key: "sector", type: "cat", label: "Sector", get: (r) => r.sector },
    { key: "subsector", type: "cat", label: getClassTaxonomy().isVisible("subsector") ? "Subsector" : getClassTaxonomy().label("subindustry"), get: (r) => r.subsector },
    ...(groupBy !== "bucket" ? [{ key: "bucket", type: "cat", label: LIQ_NAME_COLS.bucket.label, get: (r: Row) => filterBucketLabel(r.bucket) } as FilterColumn<Row>] : []),
    // $ columns are in $ millions → scale 1e6 so "500M" / "2B" work as shown.
    { key: "medianMM", type: "num", label: nameCol("medianMM").label, scale: 1e6, get: (r) => r.medianMM },
    { key: "meanMM", type: "num", label: nameCol("meanMM").label, scale: 1e6, get: (r) => r.meanMM },
    { key: "p25MM", type: "num", label: nameCol("p25MM").label, scale: 1e6, get: (r) => r.p25MM },
    { key: "maxPosPct", type: "num", label: LIQ_NAME_COLS.maxPosPct.label, get: (r) => r.maxPosPct },
    { key: "maxPosMM", type: "num", label: LIQ_NAME_COLS.maxPosMM.label, scale: 1e6, get: (r) => r.maxPosMM },
    { key: "exitDays", type: "num", label: LIQ_NAME_COLS.exitDays.label, get: (r) => r.exitDays },
    ...(isGlobal ? [{ key: "advSource", type: "cat", label: "ADV source", get: (r: Row) => (r.advSource === "live" ? `Live (Yahoo ${advWin}d)` : r.advSource === "snapshot" ? "FactSet snapshot" : null) } as FilterColumn<Row>] : []),
  ], [isGlobal, groupBy, filterBucketLabel, advWin, advLbl]);
  const cf = useColumnFilters(nameFilterColumns, { persistKey: "liquidity-names" });
  // Corr / spread z live in pairStats (computed further down) — read via ref.
  const pairStatsRef = useRef<Map<string, { corr: number | null; z: number | null; asOf: string | null; stale: boolean }>>(new Map());
  const pairFilterColumns = useMemo<FilterColumn<LiquidityPair>[]>(() => [
    { key: "pair", type: "text", label: "Pair", get: (p) => `${p.a.display}/${p.b.display}` },
    { key: "bucket", type: "cat", label: LIQ_PAIR_COLS.bucket.label, get: (p) => filterBucketLabel(Math.max(p.a.bucket, p.b.bucket)) },
    { key: "advA", type: "num", label: LIQ_PAIR_COLS.advA.label, scale: 1e6, get: (p) => p.a.effAdvMM },
    { key: "advB", type: "num", label: LIQ_PAIR_COLS.advB.label, scale: 1e6, get: (p) => p.b.effAdvMM },
    // Stored 0–1, shown as a % → filter in the % shown.
    { key: "advRatio", type: "num", label: LIQ_PAIR_COLS.advRatio.label, get: (p) => (p.advRatio == null ? null : p.advRatio * 100) },
    { key: "corr", type: "num", label: LIQ_PAIR_COLS.corr.label, get: (p) => pairStatsRef.current.get(p.key)?.corr ?? null },
    // Signed z, as displayed (the sort uses |z|) so "<-2" / ">2" both work.
    { key: "spreadZ", type: "num", label: LIQ_PAIR_COLS.spreadZ.label, get: (p) => pairStatsRef.current.get(p.key)?.z ?? null },
    { key: "pairMaxPosPct", type: "num", label: LIQ_PAIR_COLS.pairMaxPosPct.label, get: (p) => p.pairMaxPosPct },
    { key: "pairMaxPosMM", type: "num", label: LIQ_PAIR_COLS.pairMaxPosMM.label, scale: 1e6, get: (p) => p.pairMaxPosMM },
    { key: "pairExitDays", type: "num", label: LIQ_PAIR_COLS.pairExitDays.label, get: (p) => p.pairExitDays },
  ], [filterBucketLabel]);
  const cfPairs = useColumnFilters(pairFilterColumns, { persistKey: "liquidity-pairs" });

  // ── Workspace + presets participation (config only; rows recompute live)
  const serializeState = useCallback(
    () => ({ cfg, groupBy, source, scopeStart, classFiltersSer: serializeClassFilters(classFilters), search, manualTickers: [...manualTickers], colFilters: cf.filters, pairsColFilters: cfPairs.filters, universePin: universePin.serialize(), advWindow }),
    [cfg, groupBy, source, scopeStart, classFilters, search, manualTickers, cf.filters, cfPairs.filters, universePin.serialize, advWindow],
  );
  const hydrateState = useCallback((state: any) => {
    if (!state || typeof state !== "object") return;
    if (state.cfg) setStoredCfg(sanitizeConfig(state.cfg));
    if (isLiqGroupBy(state.groupBy)) setGroupBy(state.groupBy);
    if (state.source === "workbook" || state.source === "global") setSource(state.source);
    const restoredStart = restoredScopeStart(state);
    if (restoredStart) setScopeStart(restoredStart);
    if (state.classFiltersSer) setClassFilters(deserializeClassFilters(state.classFiltersSer));
    if (typeof state.search === "string") setSearch(state.search);
    if (Array.isArray(state.manualTickers)) setManualTickers(new Set(state.manualTickers.filter((t: any) => typeof t === "string")));
    if (state.colFilters !== undefined) cf.setAll(state.colFilters);
    if (state.pairsColFilters !== undefined) cfPairs.setAll(state.pairsColFilters);
    if ("universePin" in state) universePin.hydrate(state.universePin);
    setAdvWindow(ADV_WINDOWS.some((w) => w.d === state.advWindow) ? state.advWindow : ADV_WINDOW);
  }, [setStoredCfg, setGroupBy, setSource, cf.setAll, cfPairs.setAll, universePin.hydrate]);
  useWorkspaceState("liquidity-capacity", serializeState, hydrateState);

  // ── ADV load (server-cached; auto-fires as the pool changes). In global mode
  // the baked snapshot supplies $ ADV, so live Yahoo is only fetched for
  // manually added symbols.
  const symbols = useMemo(
    () => (isGlobal ? [...manualTickers] : poolMeta.map((t) => t.ticker)),
    [isGlobal, poolMeta, manualTickers],
  );
  const [refreshToken, setRefreshToken] = useState(0);
  const { advMap, loading, error } = useWorkbookAdv(symbols, advWin, refreshToken);
  // The nightly server job (server/advNightly.ts) precomputes live Yahoo ADV
  // for the whole global universe; names it hasn't reached fall back to the
  // snapshot mean.
  const { bulkMap, bulkStatus, loading: bulkLoading } = useBulkAdv(isGlobal, ADV_WINDOW);

  const effBasis: AdvBasis = cfg.advBasis;

  // ── Derived: thresholds + rows + buckets
  const thresholds = useMemo(() => tierThresholds(cfg), [cfg]);
  const rows = useMemo<Row[]>(() => {
    return poolMeta.map((t: any) => {
      const key = String(t.ticker).toUpperCase();
      const entry = advMap.get(key) ?? (isGlobal ? bulkMap.get(key) : undefined);
      const g = t as GlobalRecord;
      // A name that stopped trading (server-flagged stale ADV) has no current
      // liquidity — don't fall back to the old baked snapshot either.
      const snapshotMM = !entry?.stale && isGlobal && Number.isFinite(g.dollarVolMM as number) ? (g.dollarVolMM as number) : null;
      const liveMM = entry ? basisValue(entry, effBasis) : null;
      const basisMM = liveMM ?? snapshotMM;
      const eff = effectiveAdvMM(cfg, basisMM);
      const bucket = bucketIndex(thresholds, eff);
      const tierPct = bucket >= 0 && bucket < thresholds.length ? thresholds[bucket].tier.pct : null;
      const maxPct = maxPositionPct(cfg, eff);
      const usName = !t.nation || t.nation === "UNITED STATES";
      return {
        ticker: t.ticker,
        display: isGlobal && !usName && g.fdsTicker ? g.fdsTicker : t.ticker,
        name: t.name || t.ticker,
        nation: t.nation || "",
        economy: t.economy || "—",
        sector: t.sector || "—",
        // Bloomberg BICS: subsector only repeats the industry group — show the sub-industry.
        subsector: (getClassTaxonomy().isVisible("subsector") ? t.subsector : t.subindustry) || "—",
        industryGroup: t.industryGroup || "—",
        industry: t.industry || "—",
        subindustry: t.subindustry || "—",
        medianMM: entry?.medianUsdMM ?? null,
        meanMM: entry?.advUsdMM ?? snapshotMM,
        p25MM: entry?.p25UsdMM ?? null,
        effAdvMM: eff,
        maxPosPct: maxPct,
        maxPosMM: maxPct == null ? null : (maxPct / 100) * cfg.aumMM,
        bucket,
        exitDays: tierPct == null ? null : exitDaysFor(cfg, tierPct, eff),
        delisted: entry?.delisted === true,
        advSource: liveMM != null ? "live" : snapshotMM != null ? "snapshot" : null,
      };
    });
  }, [poolMeta, advMap, bulkMap, cfg, thresholds, isGlobal, effBasis]);

  // How many in-scope names ride on live nightly ADV vs the snapshot fallback.
  const liveCount = useMemo(
    () => (isGlobal ? rows.filter((r) => r.advSource === "live").length : rows.length),
    [rows, isGlobal],
  );

  const asOf = useMemo(() => {
    let latest: string | null = null;
    for (const e of advMap.values()) if (e.asOf && (!latest || e.asOf > latest)) latest = e.asOf;
    return latest;
  }, [advMap]);

  // Cumulative count clearing each tier (name clears tier i when bucket ≤ i).
  const tierCounts = useMemo(
    () => thresholds.map((_, i) => rows.filter((r) => r.bucket >= 0 && r.bucket <= i).length),
    [rows, thresholds],
  );
  const belowFloor = rows.filter((r) => r.bucket === thresholds.length).length;
  const noData = rows.filter((r) => r.bucket === -1).length;

  // ── Sort (applies within each group)
  const sort = useTableSort<Row>("effAdvMM", "desc", "desc", "liqcap");
  const accessor = useCallback((row: Row, key: string) => {
    switch (key) {
      case "ticker": return row.display;
      case "name": return row.name;
      case "nation": return row.nation || null;
      case "sector": return row.sector;
      case "subsector": return row.subsector;
      case "medianMM": return row.medianMM;
      case "meanMM": return row.meanMM;
      case "p25MM": return row.p25MM;
      case "effAdvMM": return row.effAdvMM;
      case "maxPosPct": return row.maxPosPct;
      case "maxPosMM": return row.maxPosMM;
      case "exitDays": return row.exitDays;
      case "bucket": return row.bucket === -1 ? null : row.bucket;
      default: return null;
    }
  }, []);

  // Column filters run on the full scoped set BEFORE grouping + render caps.
  const filteredRows = useMemo(() => cf.apply(rows), [cf.apply, rows]);
  const filteredNoData = useMemo(() => filteredRows.filter((r) => r.bucket === -1).length, [filteredRows]);

  interface Group { key: string; label: string; sublabel?: string; rows: Row[] }
  const groups = useMemo<Group[]>(() => {
    const rows = filteredRows;
    if (LIQ_CLASS_GROUPS.includes(groupBy as LiqClassGroup)) {
      const level = groupBy as LiqClassGroup;
      const byGroup = new Map<string, Row[]>();
      for (const r of rows) {
        const g = r[level] || "—";
        if (!byGroup.has(g)) byGroup.set(g, []);
        byGroup.get(g)!.push(r);
      }
      return Array.from(byGroup.entries())
        .sort((a, b) => a[0].localeCompare(b[0]))
        .map(([g, list]) => ({ key: level === "sector" ? `sec:${g}` : `${level}:${g}`, label: g, rows: sort.apply(list, accessor) }));
    }
    if (groupBy === "flat") {
      return [{ key: "all", label: "", rows: sort.apply(rows, accessor) }];
    }
    const out: Group[] = [];
    thresholds.forEach((th, i) => {
      const list = rows.filter((r) => r.bucket === i);
      out.push({
        key: `tier:${i}`,
        label: `${th.tier.label} ≥ ${th.tier.pct}% (${fmtUsdMM((th.tier.pct / 100) * cfg.aumMM)})`,
        sublabel: `needs ≥ ${fmtUsdMM(th.requiredAdvMM)} ADV`,
        rows: sort.apply(list, accessor),
      });
    });
    out.push({ key: "floor", label: "Below floor", sublabel: "cannot support the smallest tier", rows: sort.apply(rows.filter((r) => r.bucket === thresholds.length), accessor) });
    if (filteredNoData > 0) out.push({ key: "nodata", label: "No ADV data", rows: sort.apply(rows.filter((r) => r.bucket === -1), accessor) });
    return out;
  }, [filteredRows, groupBy, thresholds, cfg.aumMM, sort.sortKey, sort.sortDir, accessor, filteredNoData]);

  const bucketName = useCallback((b: number): string => {
    if (b === -1) return "—";
    if (b === thresholds.length) return "Below floor";
    return thresholds[b]?.tier.label ?? "—";
  }, [thresholds]);

  // ── Collapsible groups (keys are stable: tier:i / sec:name / floor / nodata)
  const grpCollapse = useCollapsedGroups("reit-viz:liquidity-capacity:collapsed-v1");
  const collapsed = grpCollapse.collapsed;
  const toggleGroup = grpCollapse.toggle;

  // One list of header and name rows, paged, so every row stays reachable and the
  // DOM stays small on the ~9.4k-name universe.
  const nameItems = useMemo(() => {
    const out: ({ kind: "group"; group: Group } | { kind: "row"; group: Group; row: Row })[] = [];
    for (const g of groups) {
      if (groupBy !== "flat") out.push({ kind: "group", group: g });
      if (groupBy === "flat" || !collapsed.has(g.key)) for (const row of g.rows) out.push({ kind: "row", group: g, row });
    }
    return out;
  }, [groups, collapsed, groupBy]);
  const namePager = usePagedRows(nameItems);
  const allCollapsed = groupBy !== "flat" && grpCollapse.allCollapsed(groups.map((g) => g.key));
  const collapseAll = useCallback(() => {
    grpCollapse.toggleAll(groups.map((g) => g.key));
  }, [grpCollapse.toggleAll, groups]);

  // ── Pairs view: liquidity-matched pair ideas within a classification group
  const [pageView, setPageView] = usePersistedState<"names" | "pairs">("reit-viz:liquidity-capacity:view-v1", "names");
  const [storedPairCfg, setStoredPairCfg] = usePersistedState<PairCfg>("reit-viz:liquidity-capacity:pairs-v1", DEFAULT_PAIR_CFG);
  const pairCfg = useMemo(() => sanitizePairCfg(storedPairCfg), [storedPairCfg]);
  const patchPairCfg = useCallback(
    (patch: Partial<PairCfg>) => setStoredPairCfg((prev) => ({ ...sanitizePairCfg(prev), ...patch })),
    [setStoredPairCfg],
  );

  const pairLegs = useMemo<PairLeg[]>(() => (pageView !== "pairs" ? [] : rows.map((r) => ({
    ticker: r.ticker,
    display: r.display,
    name: r.name,
    group: r[pairCfg.level] || "—",
    bucket: r.bucket,
    effAdvMM: r.effAdvMM,
    maxPosPct: r.maxPosPct,
    maxPosMM: r.maxPosMM,
    exitDays: r.exitDays,
  }))), [pageView, rows, pairCfg.level]);
  const pairOpts = useMemo(() => ({
    sameBucketOnly: pairCfg.sameBucketOnly,
    minAdvRatio: pairCfg.minAdvRatioPct / 100,
    maxTier: Math.min(pairCfg.maxTier, Math.max(0, thresholds.length - 1)),
  }), [pairCfg.sameBucketOnly, pairCfg.minAdvRatioPct, pairCfg.maxTier, thresholds.length]);
  // Workbook pairs follow the settings live. A global run is thousands of names,
  // so it waits for Run and works on a worker.
  const localPairs = useMemo(() => (pageView === "pairs" && !isGlobal ? buildLiquidityPairs(pairLegs, pairOpts) : null), [pageView, isGlobal, pairLegs, pairOpts]);
  const pairKey = useMemo(() => JSON.stringify([pairOpts, pairLegs.length, pairLegs.reduce((s, l) => s + (l.effAdvMM ?? 0), 0), pairCfg.level]), [pairOpts, pairLegs, pairCfg.level]);
  const [globalPairs, setGlobalPairs] = useState<{ key: string; result: PairGenResult } | null>(null);
  const [pairsRunning, setPairsRunning] = useState(false);
  const [pairsError, setPairsError] = useState<string | null>(null);
  const pairsAbort = useRef<AbortController | null>(null);
  useEffect(() => () => pairsAbort.current?.abort(), []);
  const cancelGlobalPairs = useCallback(() => pairsAbort.current?.abort(), []);
  const runGlobalPairs = useCallback(async () => {
    setPairsRunning(true);
    setPairsError(null);
    const abort = new AbortController();
    pairsAbort.current = abort;
    const pool = new RealWorkerPool(() => new Worker(new URL("../workers/liquidityPairs.worker.ts", import.meta.url), { type: "module" }), 1);
    try {
      const result = await untilAborted(pool.run<PairGenResult>({ legs: pairLegs, opts: pairOpts }), abort.signal);
      if (result) setGlobalPairs({ key: pairKey, result });
    } catch (e: any) {
      if (e?.name !== "AbortError") setPairsError(`This run couldn't finish: ${e?.message ?? "unknown error"}. Raise the ADV ratio floor or narrow the group.`);
    } finally {
      pool.terminate();
      pairsAbort.current = null;
      setPairsRunning(false);
    }
  }, [pairLegs, pairOpts, pairKey]);
  const pairResult = isGlobal ? (globalPairs?.key === pairKey ? globalPairs.result : null) : localPairs;

  // Correlation column: cache-only bulk closes read (the nightly ADV job keeps
  // the whole universe's bars warm server-side), Pearson on 63d daily returns.
  const corrSymbols = useMemo(() => {
    if (!pairResult) return [] as string[];
    const seen = new Set<string>();
    for (const g of pairResult.groups) {
      for (const p of g.pairs) {
        seen.add(p.a.display.toUpperCase());
        seen.add(p.b.display.toUpperCase());
      }
    }
    return [...seen].sort();
  }, [pairResult]);
  const { data: closesData } = useQuery({
    queryKey: ["liqcap-pair-closes", corrSymbols.join(",")],
    enabled: pageView === "pairs" && corrSymbols.length > 0,
    staleTime: 10 * 60_000,
    queryFn: async () => {
      const out: Record<string, CloseSeries> = {};
      for (let i = 0; i < corrSymbols.length; i += CLOSES_PAGE) {
        const res = await apiRequest("POST", "/api/yahoo-prices/closes", { tickers: corrSymbols.slice(i, i + CLOSES_PAGE), days: ADV_WINDOW + 17 });
        const json = await res.json();
        Object.assign(out, json?.results ?? {});
      }
      return out;
    },
  });
  // On a worker: a Global group's corr and z are a full pass over every pair.
  const [pairStats, setPairStats] = useState<Map<string, PairStat>>(() => new Map());
  useEffect(() => {
    if (!pairResult || !closesData) { setPairStats(new Map()); return; }
    let live = true;
    const pairs = pairResult.groups.flatMap((g) => g.pairs.map((p) => ({ key: p.key, a: p.a.display.toUpperCase(), b: p.b.display.toUpperCase() })));
    const pool = createSweepPool(() => new Worker(new URL("../workers/liquidityPairs.worker.ts", import.meta.url), { type: "module" }), 1);
    void pool.run<[string, PairStat][]>({ type: "stats", pairs, closes: closesData, window: ADV_WINDOW }, async () => computePairStats(pairs, closesData, ADV_WINDOW))
      .then((rows) => { if (live && rows) setPairStats(new Map(rows)); })
      .finally(() => pool.terminate());
    return () => { live = false; pool.terminate(); };
  }, [pairResult, closesData]);
  pairStatsRef.current = pairStats;

  const pairSort = useTableSort<LiquidityPair>("pairMaxPosPct", "desc", "desc", "liqcap-pairs");

  // ── Saved-workspace snapshot: the session state above + view / pairs config /
  //    basket / geo / table sorts.
  const serializeWorkspace = useCallback(() => ({
    ...serializeState(),
    basketId: basketScope.basketId,
    geoNations: [...geo.state.nations],
    geoExchanges: [...geo.state.exchanges],
    pageView,
    pairCfg,
    sortKey: sort.sortKey,
    sortDir: sort.sortDir,
    pairSortKey: pairSort.sortKey,
    pairSortDir: pairSort.sortDir,
  }), [serializeState, basketScope.basketId, geo.state.nations, geo.state.exchanges, pageView, pairCfg,
    sort.sortKey, sort.sortDir, pairSort.sortKey, pairSort.sortDir]);
  const restoreWorkspace = useCallback((state: any) => {
    if (!state || typeof state !== "object") return;
    hydrateState(state);
    if (typeof state.basketId === "string") basketScope.setBasketId(state.basketId);
    if (Array.isArray(state.geoNations)) geo.setNations(new Set(state.geoNations));
    if (Array.isArray(state.geoExchanges)) geo.setExchanges(new Set(state.geoExchanges));
    if (state.pageView === "names" || state.pageView === "pairs") setPageView(state.pageView);
    if (state.pairCfg && typeof state.pairCfg === "object") setStoredPairCfg(sanitizePairCfg(state.pairCfg));
    const dirOk = (d: any) => d === "asc" || d === "desc";
    if (typeof state.sortKey === "string" && dirOk(state.sortDir)) sort.setSort(state.sortKey, state.sortDir);
    if (typeof state.pairSortKey === "string" && dirOk(state.pairSortDir)) pairSort.setSort(state.pairSortKey, state.pairSortDir);
  }, [hydrateState, basketScope.setBasketId, geo.setNations, geo.setExchanges, setPageView, setStoredPairCfg, sort.setSort, pairSort.setSort]);
  useWorkspaceTab("liquidity-capacity", serializeWorkspace, restoreWorkspace);
  const pairAccessor = useCallback((p: LiquidityPair, key: string) => {
    switch (key) {
      case "pair": return p.a.display;
      case "bucket": return Math.max(p.a.bucket, p.b.bucket);
      case "advA": return p.a.effAdvMM;
      case "advB": return p.b.effAdvMM;
      case "advRatio": return p.advRatio;
      case "corr": return pairStats.get(p.key)?.corr ?? null;
      case "spreadZ": {
        const z = pairStats.get(p.key)?.z;
        return z == null ? null : Math.abs(z); // sort by dislocation magnitude
      }
      case "pairMaxPosPct": return p.pairMaxPosPct;
      case "pairExitDays": return p.pairExitDays;
      default: return null;
    }
  }, [pairStats]);
  // Column filters apply per group before sort + the per-group render cap; groups
  // emptied by an active filter drop out. pairStats is a dep (corr/z filters read it).
  const pairBaseRows = useMemo(() => (pairResult ? pairResult.groups.flatMap((g) => g.pairs) : []), [pairResult]);
  const pairFilterActive = cfPairs.active.length > 0;
  const pairGroups = useMemo(() => {
    if (!pairResult) return [];
    return pairResult.groups
      .map((g) => ({ label: g.label, pairs: pairSort.apply(cfPairs.apply(g.pairs), pairAccessor) }))
      .filter((g) => !pairFilterActive || g.pairs.length > 0);
  }, [pairResult, pairSort.sortKey, pairSort.sortDir, pairAccessor, cfPairs.apply, pairFilterActive, pairStats]);
  const pairFilteredCount = useMemo(() => pairGroups.reduce((n, g) => n + g.pairs.length, 0), [pairGroups]);
  const pairCollapse = useCollapsedGroups("reit-viz:liquidity-capacity:pairs-collapsed-v1");
  const pairItems = useMemo(() => {
    const out: ({ kind: "group"; label: string; count: number } | { kind: "pair"; pair: LiquidityPair })[] = [];
    for (const g of pairGroups) {
      out.push({ kind: "group", label: g.label, count: g.pairs.length });
      if (!pairCollapse.isCollapsed(g.label)) for (const pair of g.pairs) out.push({ kind: "pair", pair });
    }
    return out;
  }, [pairGroups, pairCollapse.isCollapsed]);
  const pairPager = usePagedRows(pairItems);

  const exportPairsCsv = useCallback(() => {
    if (!pairResult || pairResult.totalPairs === 0) return;
    const headers = ["leg_a", "leg_b", "group", "bucket_a", "bucket_b", "adv_a_mm", "adv_b_mm", "adv_ratio", "corr_63d", "spread_z_63d", "stale_as_of", "pair_max_pos_pct", "pair_max_pos_mm", "pair_exit_days"];
    // Column-filtered + sorted view (pairGroups), uncapped.
    const dataRows = pairGroups.flatMap((g) => g.pairs.map((p) => [
      p.a.display, p.b.display, `"${p.group.replace(/"/g, '""')}"`, bucketName(p.a.bucket), bucketName(p.b.bucket),
      p.a.effAdvMM?.toFixed(2) ?? "", p.b.effAdvMM?.toFixed(2) ?? "", p.advRatio.toFixed(3),
      pairStats.get(p.key)?.corr?.toFixed(3) ?? "", pairStats.get(p.key)?.z?.toFixed(2) ?? "",
      pairStats.get(p.key)?.stale ? pairStats.get(p.key)?.asOf ?? "stale" : "",
      p.pairMaxPosPct?.toFixed(3) ?? "", p.pairMaxPosMM?.toFixed(1) ?? "", p.pairExitDays?.toFixed(2) ?? "",
    ]));
    const csv = [headers.join(","), ...dataRows.map((r) => r.join(","))].join("\n");
    const blob = new Blob([csv], { type: "text/csv" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `liquidity-pairs-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }, [pairResult, pairGroups, pairStats, bucketName]);

  // ── Tier editing
  const setTierPct = useCallback((idx: number, pct: number) => {
    const tiers = cfg.tiers.map((t, i) => (i === idx ? { ...t, pct } : t));
    patchCfg({ tiers });
  }, [cfg.tiers, patchCfg]);
  const setTierLabel = useCallback((idx: number, label: string) => {
    const tiers = cfg.tiers.map((t, i) => (i === idx ? { ...t, label } : t));
    patchCfg({ tiers });
  }, [cfg.tiers, patchCfg]);
  const addTier = useCallback(() => {
    if (cfg.tiers.length >= 6) return;
    const minPct = Math.min(...cfg.tiers.map((t) => t.pct));
    patchCfg({ tiers: [...cfg.tiers, { label: `Tier ${cfg.tiers.length + 1}`, pct: Math.max(0.25, minPct / 2) }] });
  }, [cfg.tiers, patchCfg]);
  const removeTier = useCallback((idx: number) => {
    if (cfg.tiers.length <= 1) return;
    patchCfg({ tiers: cfg.tiers.filter((_, i) => i !== idx) });
  }, [cfg.tiers, patchCfg]);

  // ── CSV export
  const exportCsv = useCallback(() => {
    const flat = groups.flatMap((g) => g.rows);
    if (flat.length === 0) return;
    const headers = ["ticker", "name", "country", "sector", "subsector", "bucket", "median_adv_mm", "mean_adv_mm", "p25_adv_mm", "eff_adv_mm", "max_pos_pct", "max_pos_mm", "exit_days", "adv_source"];
    const dataRows = flat.map((r) => [
      r.display, `"${r.name.replace(/"/g, '""')}"`, `"${r.nation}"`, `"${r.sector}"`, `"${r.subsector}"`, bucketName(r.bucket),
      r.medianMM?.toFixed(2) ?? "", r.meanMM?.toFixed(2) ?? "", r.p25MM?.toFixed(2) ?? "", r.effAdvMM?.toFixed(2) ?? "",
      r.maxPosPct?.toFixed(3) ?? "", r.maxPosMM?.toFixed(1) ?? "", r.exitDays?.toFixed(2) ?? "", r.advSource ?? "",
    ]);
    const csv = [headers.join(","), ...dataRows.map((r) => r.join(","))].join("\n");
    const blob = new Blob([csv], { type: "text/csv" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `liquidity-capacity-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }, [groups, bucketName]);

  const inputCls = "text-[11px] font-mono bg-background border border-border rounded px-2 py-1 text-foreground";
  const labelCls = "text-[9px] uppercase text-muted-foreground tracking-wider";
  const colCount = 12; // ≥ max visible columns in either mode (only used for colSpan)

  return (
    <div className="h-full overflow-y-auto" data-testid="liquidity-capacity-page">
      <div className="p-3 text-xs font-mono space-y-3">
        {/* Title */}
        <div className="flex items-start justify-between gap-2">
          <div>
            <h1 className="text-base font-bold">Liquidity Capacity</h1>
            <p className="text-[10px] text-muted-foreground">
              Required ADV per sizing tier = AUM × position% ÷ (days × participation); each name is bucketed by the largest
              tier its real {advWin}-day {effBasis} $ ADV clears{isGlobal ? " (names the nightly live job hasn't reached use the FactSet snapshot mean, tagged \"snap\")" : ""}.
              "Size for the exit" also requires the position to clear in the exit window — the binding (larger) requirement wins.
            </p>
          </div>
          <PagePresets
            storageKey="reit-viz:liquidity-capacity:presets"
            // The workspace snapshot = settings + the universe definition (class filters, search,
            // typed names, basket, geo); PagePresets strips the page's universePin from it.
            capture={serializeWorkspace}
            apply={(s: any) => { if (s && typeof s === "object") restoreWorkspace(s); }}
            testIdPrefix="liqcap-presets"
            universe={() => poolMeta.map((t: any) => String(t.ticker))}
            pin={universePin}
          />
        </div>
        {universePin.state && (
          <UniversePinBanner pin={universePin} liveTickers={liveTickers} available={poolTickers} testIdPrefix="liqcap-pin" />
        )}

        {/* Universe source + scoping filters */}
        <div className="flex items-center gap-1.5 flex-wrap">
          <ClassificationFiltersWithSource
            workbookTickers={universeNarrowed}
            filters={classFilters}
            onFiltersChange={setClassFilters}
            search={search}
            onSearchChange={setSearch}
            manualTickers={manualTickers}
            onManualTickersChange={setManualTickers}
            filteredCount={poolMeta.length}
            totalCount={universeNarrowed.length}
            testIdPrefix="liqcap"
            source={source}
            onSourceChange={(s) => setSource(s === "global" ? "global" : "workbook")}
            start={scopeStart}
            onStartChange={setScopeStart}
            blank={isGlobal && scopeStart === "blank" && !basketScope.members && !hasClfFilters(classFilters) && !search && manualTickers.size === 0 && !geo.hasActiveGeo}
            extraFilters={geo.geoFilterUI}
            allowUnknownTickers
          >
            <BasketScopeSelect scope={basketScope} />
            <BasketPriceOnlyNote scope={basketScope} count={basketExtras.length} />
          </ClassificationFiltersWithSource>
        </div>

        {/* Book config */}
        <div className="flex flex-wrap items-end gap-3 border border-border rounded p-2 bg-card/40">
          <div className="flex flex-col">
            <label className={labelCls}>AUM / GMV ($MM)</label>
            <div className="flex items-center gap-1 mt-0.5">
              <input type="number" min={1} step={100} value={cfg.aumMM}
                onChange={(e) => { const v = parseFloat(e.target.value); if (Number.isFinite(v) && v > 0) patchCfg({ aumMM: v }); }}
                className={`${inputCls} w-24`} data-testid="liqcap-aum" />
              {AUM_CHIPS_MM.map((mm) => (
                <button key={mm} onClick={() => patchCfg({ aumMM: mm })}
                  className={`text-[10px] px-1.5 py-1 rounded border ${cfg.aumMM === mm ? "bg-primary text-primary-foreground border-primary" : "bg-background text-muted-foreground border-border hover:text-foreground"}`}
                  data-testid={`liqcap-aum-chip-${mm}`}>
                  {mm >= 1000 ? `$${mm / 1000}B` : `$${mm}M`}
                </button>
              ))}
            </div>
          </div>
          <div className="flex flex-col">
            <label className={labelCls} title="Trading days to build a full position">Build days</label>
            <input type="number" min={1} step={1} value={cfg.buildDays}
              onChange={(e) => { const v = parseFloat(e.target.value); if (Number.isFinite(v) && v > 0) patchCfg({ buildDays: v }); }}
              className={`${inputCls} mt-0.5 w-16`} data-testid="liqcap-build-days" />
          </div>
          <div className="flex flex-col">
            <label className={labelCls} title="% of a day's volume you can trade without moving the name">Participation %</label>
            <input type="number" min={1} max={100} step={1} value={cfg.participationPct}
              onChange={(e) => { const v = parseFloat(e.target.value); if (Number.isFinite(v) && v > 0) patchCfg({ participationPct: v }); }}
              className={`${inputCls} mt-0.5 w-16`} data-testid="liqcap-participation" />
          </div>
          <label className="flex items-center gap-1.5 text-[11px] pb-1 cursor-pointer"
            title="Also require every tier to be fully exitable in the exit window — the binding (larger) ADV requirement wins">
            <input type="checkbox" checked={cfg.sizeForExit} onChange={(e) => patchCfg({ sizeForExit: e.target.checked })} data-testid="liqcap-size-for-exit" />
            Size for the exit
          </label>
          {cfg.sizeForExit && (
            <>
              <div className="flex flex-col">
                <label className={labelCls}>Exit days</label>
                <input type="number" min={0.5} step={0.5} value={cfg.exitDays}
                  onChange={(e) => { const v = parseFloat(e.target.value); if (Number.isFinite(v) && v > 0) patchCfg({ exitDays: v }); }}
                  className={`${inputCls} mt-0.5 w-16`} data-testid="liqcap-exit-days" />
              </div>
              <div className="flex flex-col">
                <label className={labelCls}>Exit part. %</label>
                <input type="number" min={1} max={100} step={1} value={cfg.exitParticipationPct}
                  onChange={(e) => { const v = parseFloat(e.target.value); if (Number.isFinite(v) && v > 0) patchCfg({ exitParticipationPct: v }); }}
                  className={`${inputCls} mt-0.5 w-16`} data-testid="liqcap-exit-participation" />
              </div>
            </>
          )}
          <div className="flex flex-col">
            <label className={labelCls} title="Shrink every name's ADV for a stressed / deleveraging tape (ADV compresses 30–50% in a real unwind)">Stress haircut %</label>
            <input type="number" min={0} max={90} step={5} value={cfg.stressHaircutPct}
              onChange={(e) => { const v = parseFloat(e.target.value); if (Number.isFinite(v) && v >= 0 && v <= 90) patchCfg({ stressHaircutPct: v }); }}
              className={`${inputCls} mt-0.5 w-16`} data-testid="liqcap-haircut" />
          </div>
          <div className="flex flex-col">
            <label className={labelCls} title={isGlobal
              ? "Live nightly Yahoo ADV where available; names the nightly job can't reach fall back to the snapshot mean regardless of basis."
              : "Median ignores earnings/rebalance volume spikes — the honest sizing number. P25 is a quiet-tape read."}>ADV basis</label>
            <select value={effBasis}
              onChange={(e) => patchCfg({ advBasis: e.target.value as AdvBasis })}
              className={`${inputCls} mt-0.5`} data-testid="liqcap-basis">
              <option value="median">Median ({advLbl})</option>
              <option value="mean">Mean ({advLbl})</option>
              <option value="p25">25th pct ({advLbl})</option>
            </select>
          </div>
          <div className="flex flex-col">
            <label className={labelCls} title={isGlobal
              ? "Global mode reads the nightly server job, which computes the 63-day (3M) window only."
              : "Trailing window of daily $ volume: 1M reacts to a recent change in trading (index adds, a deal), 6M is steadier."}>ADV window</label>
            <select value={advWin} disabled={isGlobal}
              onChange={(e) => setAdvWindow(Number(e.target.value))}
              className={`${inputCls} mt-0.5 disabled:opacity-50`} data-testid="liqcap-adv-window">
              {ADV_WINDOWS.map((w) => <option key={w.d} value={w.d}>{w.label} ({w.d}d)</option>)}
            </select>
          </div>
          <div className="flex-1" />
          <div className="flex flex-col items-end gap-0.5">
            {isGlobal ? (
              <span className="text-[9px] text-muted-foreground text-right" data-testid="liqcap-snapshot-note">
                {bulkLoading
                  ? "loading nightly ADV…"
                  : `live nightly ADV: ${liveCount.toLocaleString()} of ${rows.length.toLocaleString()} in scope`}
                <br />
                {bulkStatus?.finishedAt
                  ? `last refresh ${fmtRefreshTime(bulkStatus.finishedAt)}`
                  : bulkStatus?.running
                    ? `refresh running (${bulkStatus.attempted}/${bulkStatus.total})…`
                    : "rest from FactSet snapshot"}
              </span>
            ) : (
              <>
                <button onClick={() => setRefreshToken(Date.now())} disabled={loading}
                  className="text-[10px] px-2 py-1 rounded border border-border text-muted-foreground hover:text-foreground hover:bg-card/80 disabled:opacity-50"
                  data-testid="liqcap-refresh" title="Force a fresh Yahoo re-pull server-side">
                  {loading ? "Loading ADV…" : "Refresh ADV"}
                </button>
                {asOf && <span className="text-[9px] text-muted-foreground">as of {asOf}</span>}
              </>
            )}
          </div>
        </div>

        {/* Sizing tiers */}
        <div className="flex flex-wrap items-end gap-2 border border-border rounded p-2 bg-card/40">
          <span className={`${labelCls} pb-1.5`}>Sizing tiers (% of AUM)</span>
          {cfg.tiers.map((tier, i) => (
            <div key={i} className="flex items-center gap-1 border border-border rounded px-1.5 py-1 bg-background">
              <input value={tier.label} onChange={(e) => setTierLabel(i, e.target.value)}
                className="text-[11px] font-mono bg-transparent w-16 outline-none" data-testid={`liqcap-tier-label-${i}`} />
              <input type="number" min={0.1} step={0.25} value={tier.pct}
                onChange={(e) => { const v = parseFloat(e.target.value); if (Number.isFinite(v) && v > 0) setTierPct(i, v); }}
                className={`${inputCls} w-16`} data-testid={`liqcap-tier-pct-${i}`} />
              <span className="text-[10px] text-muted-foreground">%</span>
              {cfg.tiers.length > 1 && (
                <button onClick={() => removeTier(i)} className="text-[10px] text-muted-foreground hover:text-rose-400 px-0.5" title="Remove tier" data-testid={`liqcap-tier-remove-${i}`}>×</button>
              )}
            </div>
          ))}
          {cfg.tiers.length < 6 && (
            <button onClick={addTier} className="text-[10px] px-2 py-1 rounded border border-border text-muted-foreground hover:text-foreground" data-testid="liqcap-tier-add">+ tier</button>
          )}
          <div className="flex-1" />
          <div className="flex items-center gap-0.5 pb-0.5 mr-2">
            {(["names", "pairs"] as const).map((v) => (
              <button key={v} onClick={() => setPageView(v)}
                className={`text-[10px] px-2 py-1 rounded border ${pageView === v ? "bg-sky-700 dark:bg-sky-600 text-white border-sky-700 dark:border-sky-600" : "bg-background text-muted-foreground border-border hover:text-foreground"}`}
                data-testid={`liqcap-view-${v}`}>
                {v === "names" ? "Names" : "Pairs"}
              </button>
            ))}
          </div>
          {pageView === "names" && (
            <div className="flex items-center gap-0.5 pb-0.5">
              {(["bucket", ...classTax.keys.filter((k): k is LiqClassGroup => LIQ_CLASS_GROUPS.includes(k as LiqClassGroup)), "flat"] as LiqGroupBy[]).map((g) => (
                <button key={g} onClick={() => setGroupBy(g)}
                  className={`text-[10px] px-2 py-1 rounded border ${groupBy === g ? "bg-primary text-primary-foreground border-primary" : "bg-background text-muted-foreground border-border hover:text-foreground"}`}
                  data-testid={`liqcap-group-${g}`}>
                  {g === "bucket" ? "By bucket" : g === "flat" ? "Flat" : `By ${classTax.label(g).toLowerCase()}`}
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Pairs view controls */}
        {pageView === "pairs" && (
          <div className="flex flex-wrap items-end gap-3 border border-border rounded p-2 bg-card/40" data-testid="liqcap-pairs-controls">
            <div className="flex flex-col">
              <label className={labelCls} title="Pairs only form between names sharing this classification value">Pair within</label>
              <select value={pairCfg.level} onChange={(e) => patchPairCfg({ level: e.target.value as PairLevel })}
                className={`${inputCls} mt-0.5`} data-testid="liqcap-pair-level">
                {visibleLevelsOf(PAIR_LEVELS, "value").map((l) => <option key={l.value} value={l.value}>{l.label}</option>)}
              </select>
            </div>
            <label className="flex items-center gap-1.5 pb-1 cursor-pointer" title="Both legs must have cleared the same sizing tier">
              <input type="checkbox" checked={pairCfg.sameBucketOnly}
                onChange={(e) => patchPairCfg({ sameBucketOnly: e.target.checked })} data-testid="liqcap-pair-samebucket" />
              <span className="text-[11px]">Same bucket only</span>
            </label>
            <div className="flex flex-col">
              <label className={labelCls} title="Smaller leg's ADV must be at least this % of the larger leg's — keeps the legs tradeable at equal size">Min ADV ratio %</label>
              <input type="number" min={0} max={100} step={5} value={pairCfg.minAdvRatioPct}
                onChange={(e) => { const v = parseFloat(e.target.value); if (Number.isFinite(v) && v >= 0 && v <= 100) patchPairCfg({ minAdvRatioPct: v }); }}
                className={`${inputCls} mt-0.5 w-20`} data-testid="liqcap-pair-minratio" />
            </div>
            <div className="flex flex-col">
              <label className={labelCls} title="Only names that cleared at least this tier enter the pairing pool">Min tier</label>
              <select value={String(Math.min(pairCfg.maxTier, thresholds.length - 1))}
                onChange={(e) => patchPairCfg({ maxTier: parseInt(e.target.value) })}
                className={`${inputCls} mt-0.5`} data-testid="liqcap-pair-mintier">
                {thresholds.map((th, i) => (
                  <option key={i} value={String(i)}>{i === thresholds.length - 1 ? "Any bucketed" : `${th.tier.label} or better`}</option>
                ))}
              </select>
            </div>
            <div className="text-[10px] text-muted-foreground pb-1">
              Legs pair within a {visibleLevelsOf(PAIR_LEVELS, "value", () => true).find((l) => l.value === pairCfg.level)?.label.toLowerCase()}; pair size = the smaller leg's capacity, exit = the slower leg.
            </div>
            {isGlobal && (
              <div className="pb-0.5">
                <GroupRunButton count={rows.length} running={pairsRunning} ran={globalPairs?.key === pairKey} onRun={runGlobalPairs} onCancel={cancelGlobalPairs} testId="liqcap-pairs-run" />
              </div>
            )}
          </div>
        )}

        {/* Summary strip: required ADV + cumulative counts per tier */}
        <div className="flex flex-wrap gap-2" data-testid="liqcap-summary">
          {thresholds.map((th, i) => (
            <div key={i} className="border border-border rounded px-2.5 py-1.5 bg-card/40">
              <div className="text-[10px] text-muted-foreground">
                {th.tier.label} {th.tier.pct}% = {fmtUsdMM((th.tier.pct / 100) * cfg.aumMM)} pos → needs ≥ <span className="text-foreground font-bold">{fmtUsdMM(th.requiredAdvMM)}</span> ADV
              </div>
              <div className="text-sm font-bold" data-testid={`liqcap-count-${i}`}>
                {tierCounts[i]} <span className="text-[10px] font-normal text-muted-foreground">names clear it</span>
              </div>
            </div>
          ))}
          <div className="border border-border rounded px-2.5 py-1.5 bg-card/40">
            <div className="text-[10px] text-muted-foreground">Below floor</div>
            <div className="text-sm font-bold text-rose-400" data-testid="liqcap-count-floor">
              {belowFloor} <span className="text-[10px] font-normal text-muted-foreground">of {rows.length}</span>
            </div>
          </div>
          {cfg.stressHaircutPct > 0 && (
            <div className="border border-amber-500/40 rounded px-2.5 py-1.5 bg-amber-500/10 text-[10px] text-amber-300 flex items-center">
              stressed: ADV × {(1 - cfg.stressHaircutPct / 100).toFixed(2)}
            </div>
          )}
        </div>

        {error && !isGlobal && <div className="text-[10px] text-rose-400">ADV load failed: {error}</div>}
        {isGlobal && global.loading && (
          <div className="text-[10px] text-muted-foreground">Loading the global universe…</div>
        )}
        {!isGlobal && loading && rows.every((r) => r.bucket === -1) && (
          <div className="text-[10px] text-muted-foreground">Computing {ADV_WINDOW}-day ADV for {symbols.length} names… (first run is cold; daily reloads are instant)</div>
        )}
        {/* Bucketed table */}
        {pageView === "names" && (
        <div className="border border-border rounded">
          <div className="flex items-center bg-card/50 border-b border-border">
            <span className="flex-1 px-2 py-1 text-[11px] font-bold">
              {rows.length} names · {tierCounts[0] ?? 0} clear the top tier
              {noData > 0 && <span className="ml-2 text-[10px] text-muted-foreground">({noData} no data)</span>}
            </span>
            {groupBy !== "flat" && rows.length > 0 && (
              <button onClick={collapseAll}
                className="px-2 py-0.5 rounded text-[10px] border border-border text-muted-foreground hover:text-foreground hover:bg-card/80"
                data-testid="liqcap-collapse-all">
                {allCollapsed ? "Expand all" : "Collapse all"}
              </button>
            )}
            <button onClick={exportCsv} disabled={rows.length === 0}
              className="mx-2 px-2 py-0.5 rounded text-[10px] border border-border text-muted-foreground hover:text-foreground hover:bg-card/80 disabled:opacity-40 disabled:cursor-not-allowed"
              data-testid="liqcap-export-csv">
              CSV
            </button>
          </div>
          <ColumnFilterBar cf={cf} shown={filteredRows.length} total={rows.length} className="px-2 py-1 border-b border-border bg-card/30" />
          {rows.length === 0 ? (
            <div className="p-3 text-[11px] text-muted-foreground">No tickers in scope — loosen the filters above.</div>
          ) : (
            <div className="overflow-auto max-h-[70vh]" data-scroll-table="">
              <table className="w-full text-[11px]">
                <thead className="sticky top-0 z-20 bg-card [&_th]:bg-card">
                  <tr>
                    <th className="text-left px-2 py-1 font-mono"><SortHeader label="Ticker" columnKey="ticker" sort={sort} filter={<ColumnFilterButton cf={cf} columnKey="ticker" rows={rows} />} /></th>
                    <th className="text-left px-2 py-1 font-mono"><SortHeader label="Name" columnKey="name" sort={sort} filter={<ColumnFilterButton cf={cf} columnKey="name" rows={rows} />} /></th>
                    {isGlobal && (
                      <th className="text-left px-2 py-1 font-mono"><SortHeader label="Country" columnKey="nation" sort={sort} filter={<ColumnFilterButton cf={cf} columnKey="nation" rows={rows} />} /></th>
                    )}
                    <th className="text-left px-2 py-1 font-mono"><SortHeader label="Sector" columnKey="sector" sort={sort} filter={<ColumnFilterButton cf={cf} columnKey="sector" rows={rows} />} /></th>
                    <th className="text-left px-2 py-1 font-mono"><SortHeader label={getClassTaxonomy().isVisible("subsector") ? "Subsector" : getClassTaxonomy().label("subindustry")} columnKey="subsector" sort={sort} filter={<ColumnFilterButton cf={cf} columnKey="subsector" rows={rows} />} /></th>
                    {groupBy !== "bucket" && (
                      <th className="text-left px-2 py-1 font-mono align-bottom"><SortHeader label={LIQ_NAME_COLS.bucket.label} hint={LIQ_NAME_COLS.bucket.hint} columnKey="bucket" sort={sort} filter={<ColumnFilterButton cf={cf} columnKey="bucket" rows={rows} />} /></th>
                    )}
                    <th className="text-right px-2 py-1 font-mono align-bottom"><SortHeader label={nameCol("medianMM").label} hint={nameCol("medianMM").hint} columnKey="medianMM" sort={sort} filter={<ColumnFilterButton cf={cf} columnKey="medianMM" rows={rows} />} align="right" /></th>
                    <th className="text-right px-2 py-1 font-mono align-bottom"><SortHeader label={nameCol("meanMM").label} hint={nameCol("meanMM").hint} columnKey="meanMM" sort={sort} filter={<ColumnFilterButton cf={cf} columnKey="meanMM" rows={rows} />} align="right" /></th>
                    <th className="text-right px-2 py-1 font-mono align-bottom"><SortHeader label={nameCol("p25MM").label} hint={nameCol("p25MM").hint} columnKey="p25MM" sort={sort} filter={<ColumnFilterButton cf={cf} columnKey="p25MM" rows={rows} />} align="right" /></th>
                    <th className="text-right px-2 py-1 font-mono align-bottom"><SortHeader label={LIQ_NAME_COLS.maxPosPct.label} hint={LIQ_NAME_COLS.maxPosPct.hint} columnKey="maxPosPct" sort={sort} filter={<ColumnFilterButton cf={cf} columnKey="maxPosPct" rows={rows} />} align="right" /></th>
                    <th className="text-right px-2 py-1 font-mono align-bottom"><SortHeader label={LIQ_NAME_COLS.maxPosMM.label} hint={LIQ_NAME_COLS.maxPosMM.hint} columnKey="maxPosMM" sort={sort} filter={<ColumnFilterButton cf={cf} columnKey="maxPosMM" rows={rows} />} align="right" /></th>
                    <th className="text-right px-2 py-1 font-mono align-bottom"><SortHeader label={LIQ_NAME_COLS.exitDays.label} hint={LIQ_NAME_COLS.exitDays.hint} columnKey="exitDays" sort={sort} filter={<ColumnFilterButton cf={cf} columnKey="exitDays" rows={rows} />} align="right" /></th>
                  </tr>
                </thead>
                <tbody>
                  {namePager.shown.map((item) => item.kind === "group"
                    ? <GroupHeaderRow key={item.group.key} group={item.group} colCount={colCount} isCollapsed={collapsed.has(item.group.key)} onToggle={toggleGroup} />
                    : <NameRow key={`${item.group.key}|${item.row.ticker}`} row={item.row} groupBy={groupBy} bucketName={bucketName} isGlobal={isGlobal} />)}
                </tbody>
              </table>
              <PagedRowsBar pager={namePager} testId="liqcap-names-pager" />
            </div>
          )}
        </div>
        )}

        {/* Pairs table */}
        {pageView === "pairs" && (
        <div className="border border-border rounded" data-testid="liqcap-pairs-table">
          <div className="flex items-center bg-card/50 border-b border-border">
            <span className="flex-1 px-2 py-1 text-[11px] font-bold">
              {pairResult?.totalPairs ?? 0} pairs · {pairGroups.length} group{pairGroups.length === 1 ? "" : "s"}
              <span className="ml-2 text-[10px] font-normal text-muted-foreground">click a pair to open it in Pairs</span>
            </span>
            {pairGroups.length > 0 && (
              <button onClick={() => pairCollapse.toggleAll(pairGroups.map((g) => g.label))}
                className="px-2 py-0.5 rounded text-[10px] border border-border text-muted-foreground hover:text-foreground hover:bg-card/80"
                data-testid="liqcap-pairs-collapse-all">
                {pairCollapse.allCollapsed(pairGroups.map((g) => g.label)) ? "Expand all" : "Collapse all"}
              </button>
            )}
            <button onClick={exportPairsCsv} disabled={(pairResult?.totalPairs ?? 0) === 0}
              className="mx-2 px-2 py-0.5 rounded text-[10px] border border-border text-muted-foreground hover:text-foreground hover:bg-card/80 disabled:opacity-40 disabled:cursor-not-allowed"
              data-testid="liqcap-pairs-export-csv">
              CSV
            </button>
          </div>
          <ColumnFilterBar cf={cfPairs} shown={pairFilteredCount} total={pairBaseRows.length} className="px-2 py-1 border-b border-border bg-card/30" />
          {pairsError ? (
            <div className="p-3 text-[11px] text-rose-400" data-testid="liqcap-pairs-error">{pairsError}</div>
          ) : isGlobal && !pairResult ? (
            <div className="p-3 text-[11px] text-muted-foreground" data-testid="liqcap-pairs-idle">
              {pairsRunning ? `Pairing ${rows.length.toLocaleString()} names…` : `Press Run to pair these ${rows.length.toLocaleString()} names.`}
            </div>
          ) : (pairResult?.groups.length ?? 0) === 0 ? (
            <div className="p-3 text-[11px] text-muted-foreground">
              No pairs at these settings — loosen the ADV ratio floor, allow cross-bucket pairs, or widen the classification level.
            </div>
          ) : (
            <div className="overflow-auto max-h-[70vh]" data-scroll-table="">
              <table className="w-full text-[11px]">
                <thead className="sticky top-0 z-20 bg-card [&_th]:bg-card">
                  <tr>
                    <th className="text-left px-2 py-1 font-mono"><SortHeader label="Pair" columnKey="pair" sort={pairSort} filter={<ColumnFilterButton cf={cfPairs} columnKey="pair" rows={pairBaseRows} />} /></th>
                    <th className="text-left px-2 py-1 font-mono align-bottom"><SortHeader label={LIQ_PAIR_COLS.bucket.label} hint={LIQ_PAIR_COLS.bucket.hint} columnKey="bucket" sort={pairSort} filter={<ColumnFilterButton cf={cfPairs} columnKey="bucket" rows={pairBaseRows} />} /></th>
                    <th className="text-right px-2 py-1 font-mono align-bottom"><SortHeader label={LIQ_PAIR_COLS.advA.label} hint={LIQ_PAIR_COLS.advA.hint} columnKey="advA" sort={pairSort} filter={<ColumnFilterButton cf={cfPairs} columnKey="advA" rows={pairBaseRows} />} align="right" /></th>
                    <th className="text-right px-2 py-1 font-mono align-bottom"><SortHeader label={LIQ_PAIR_COLS.advB.label} hint={LIQ_PAIR_COLS.advB.hint} columnKey="advB" sort={pairSort} filter={<ColumnFilterButton cf={cfPairs} columnKey="advB" rows={pairBaseRows} />} align="right" /></th>
                    <th className="text-right px-2 py-1 font-mono align-bottom"><SortHeader label={LIQ_PAIR_COLS.advRatio.label} hint={LIQ_PAIR_COLS.advRatio.hint} columnKey="advRatio" sort={pairSort} filter={<ColumnFilterButton cf={cfPairs} columnKey="advRatio" rows={pairBaseRows} />} align="right" /></th>
                    <th className="text-right px-2 py-1 font-mono align-bottom"><SortHeader label={LIQ_PAIR_COLS.corr.label} hint={LIQ_PAIR_COLS.corr.hint} columnKey="corr" sort={pairSort} filter={<ColumnFilterButton cf={cfPairs} columnKey="corr" rows={pairBaseRows} />} align="right" /></th>
                    <th className="text-right px-2 py-1 font-mono align-bottom"><SortHeader label={LIQ_PAIR_COLS.spreadZ.label} hint={LIQ_PAIR_COLS.spreadZ.hint} columnKey="spreadZ" sort={pairSort} filter={<ColumnFilterButton cf={cfPairs} columnKey="spreadZ" rows={pairBaseRows} />} align="right" /></th>
                    <th className="text-right px-2 py-1 font-mono align-bottom"><SortHeader label={LIQ_PAIR_COLS.pairMaxPosPct.label} hint={LIQ_PAIR_COLS.pairMaxPosPct.hint} columnKey="pairMaxPosPct" sort={pairSort} filter={<ColumnFilterButton cf={cfPairs} columnKey="pairMaxPosPct" rows={pairBaseRows} />} align="right" /></th>
                    <th className="text-right px-2 py-1 font-mono align-bottom"><ColHead col="pairMaxPosMM" align="right" label={LIQ_PAIR_COLS.pairMaxPosMM.label} hint={LIQ_PAIR_COLS.pairMaxPosMM.hint} filter={<ColumnFilterButton cf={cfPairs} columnKey="pairMaxPosMM" rows={pairBaseRows} />} /></th>
                    <th className="text-right px-2 py-1 font-mono align-bottom"><SortHeader label={LIQ_PAIR_COLS.pairExitDays.label} hint={LIQ_PAIR_COLS.pairExitDays.hint} columnKey="pairExitDays" sort={pairSort} filter={<ColumnFilterButton cf={cfPairs} columnKey="pairExitDays" rows={pairBaseRows} />} align="right" /></th>
                  </tr>
                </thead>
                <tbody>
                  {pairPager.shown.map((item) => item.kind === "group"
                    ? <PairGroupHeader key={`g|${item.label}`} label={item.label} count={item.count} isCollapsed={pairCollapse.isCollapsed(item.label)} onToggle={pairCollapse.toggle} />
                    : <PairRow key={item.pair.key} p={item.pair} stats={pairStats} bucketName={bucketName} />)}
                </tbody>
              </table>
              <PagedRowsBar pager={pairPager} testId="liqcap-pairs-pager" />
            </div>
          )}
        </div>
        )}

        <p className="text-[9px] text-muted-foreground">
          {isGlobal
            ? `Global mode: a nightly server job pulls fresh Yahoo daily volume for the whole ~9.4k-name universe (close × volume, FX→USD, ${ADV_WINDOW} trading days), so median/mean/p25 re-rank every day. Names Yahoo can't resolve keep the FactSet snapshot mean (blank median column). Manually added symbols fetch live immediately.`
            : `Workbook mode: $ ADV from Yahoo daily bars (close × volume, FX-converted to USD), ${ADV_WINDOW} trading days ≈ 3 months. Server cache refreshes daily, so the buckets re-rank every day. Add off-universe symbols (AAPL, …) via the +Ticker filter.`}
        </p>
      </div>
    </div>
  );
}

function PairGroupHeader({ label, count, isCollapsed, onToggle }: {
  label: string;
  count: number;
  isCollapsed: boolean;
  onToggle: (key: string) => void;
}) {
  return (
    <tr className="border-t border-border bg-card/60 cursor-pointer select-none hover:bg-card/80"
      onClick={() => onToggle(label)} data-testid={`liqcap-pairgroup-${label}`}>
      <td colSpan={10} className="px-2 py-1 font-bold text-[11px]">
        <span className="inline-block w-3 text-muted-foreground">{isCollapsed ? "▸" : "▾"}</span>
        {label}
        <span className="ml-2 font-normal text-[10px] text-muted-foreground">· {count} pair{count === 1 ? "" : "s"}</span>
      </td>
    </tr>
  );
}

function PairRow({ p, stats, bucketName }: {
  p: LiquidityPair;
  stats: Map<string, { corr: number | null; z: number | null; asOf: string | null; stale: boolean }>;
  bucketName: (b: number) => string;
}) {
        const st = stats.get(p.key);
        const corr = st?.corr;
        const z = st?.z;
        return (
          <tr key={p.key} className="border-t border-border hover:bg-card/40 cursor-pointer" data-testid={`liqcap-pair-${p.a.ticker}-${p.b.ticker}`}
            onClick={() => navigateToPairs(p.a.ticker.toUpperCase(), p.b.ticker.toUpperCase())} title={`${p.a.name}  vs  ${p.b.name} — open in Pairs`}>
            <td className="px-2 py-1 font-bold whitespace-nowrap">
              {p.a.display} <span className="text-muted-foreground font-normal">/</span> {p.b.display}
              <OpenInChartsButton ticker={`${p.a.ticker.toUpperCase()}/${p.b.ticker.toUpperCase()}`} source="Liquidity Capacity" className="ml-1.5"
                testId={`liqcap-open-charts-${p.a.ticker}/${p.b.ticker}`} />
              {st?.stale && (
                <span className="ml-1.5 px-1 rounded text-[9px] font-normal bg-amber-500/15 text-amber-800 dark:text-amber-400 border border-amber-500/40"
                  title={`A leg stopped trading — bars end ${st.asOf} (delisting or corporate action, e.g. a merger close). Corr/z are as of that date.`}
                  data-testid={`liqcap-pair-stale-${p.a.ticker}-${p.b.ticker}`}>
                  stale {st.asOf?.slice(5)}
                </span>
              )}
            </td>
            <td className="px-2 py-1 text-muted-foreground whitespace-nowrap">
              {p.a.bucket === p.b.bucket ? bucketName(p.a.bucket) : `${bucketName(p.a.bucket)} / ${bucketName(p.b.bucket)}`}
            </td>
            <td className="px-2 py-1 text-right text-muted-foreground">{fmtUsdMM(p.a.effAdvMM)}</td>
            <td className="px-2 py-1 text-right text-muted-foreground">{fmtUsdMM(p.b.effAdvMM)}</td>
            <td className="px-2 py-1 text-right">{(p.advRatio * 100).toFixed(0)}%</td>
            <td className={`px-2 py-1 text-right ${corr != null && corr >= 0.7 ? "text-emerald-400" : corr != null && corr < 0.3 ? "text-rose-400" : ""}`}>{fmtCorr(corr)}</td>
            <td className={`px-2 py-1 text-right ${st?.stale ? "text-muted-foreground dark:text-muted-foreground/60 line-through" : z != null && Math.abs(z) >= 2 ? "font-bold text-amber-400" : z != null && Math.abs(z) >= 1 ? "text-amber-300 dark:text-amber-300/70" : "text-muted-foreground"}`}
              title={st?.stale ? `Stale — bars end ${st.asOf}; the ratio is no longer live` : z == null ? undefined : z > 0 ? `${p.a.display} rich vs ${p.b.display} — fade: short ${p.a.display} / long ${p.b.display}` : `${p.a.display} cheap vs ${p.b.display} — fade: long ${p.a.display} / short ${p.b.display}`}>
              {z == null ? "—" : `${z >= 0 ? "+" : ""}${z.toFixed(2)}`}
            </td>
            <td className="px-2 py-1 text-right font-bold">{p.pairMaxPosPct == null ? "—" : `${p.pairMaxPosPct.toFixed(2)}%`}</td>
            <td className="px-2 py-1 text-right text-muted-foreground">{fmtUsdMM(p.pairMaxPosMM)}</td>
            <td className="px-2 py-1 text-right">{fmtDays(p.pairExitDays)}</td>
          </tr>
        );
}

function GroupHeaderRow({ group, colCount, isCollapsed, onToggle }: {
  group: { key: string; label: string; sublabel?: string; rows: Row[] };
  colCount: number;
  isCollapsed: boolean;
  onToggle: (key: string) => void;
}) {
  return (
    <tr className="border-t border-border bg-card/60 cursor-pointer select-none hover:bg-card/80" data-testid={`liqcap-group-${group.key}`}
      onClick={() => onToggle(group.key)}>
      <td colSpan={colCount} className="px-2 py-1 font-bold text-[11px]">
        <span className="inline-block w-3 text-muted-foreground">{isCollapsed ? "▸" : "▾"}</span>
        {group.label}
        {group.sublabel && <span className="ml-2 font-normal text-[10px] text-muted-foreground">{group.sublabel}</span>}
        <span className="ml-2 font-normal text-[10px] text-muted-foreground">· {group.rows.length} name{group.rows.length === 1 ? "" : "s"}</span>
      </td>
    </tr>
  );
}

function NameRow({ row, groupBy, bucketName, isGlobal }: {
  row: Row;
  groupBy: LiqGroupBy;
  bucketName: (b: number) => string;
  isGlobal: boolean;
}) {
  return (
        <tr className="border-t border-border hover:bg-card/40" data-testid={`liqcap-row-${row.ticker}`}>
          <td className="px-2 py-1 font-bold">
            <button onClick={() => navigateToTicker(row.ticker.toUpperCase())} className="hover:text-primary hover:underline" title="Open in Charts">
              {row.display}
            </button>
            {row.delisted && <span className="ml-1 px-1 rounded text-[9px] bg-muted text-muted-foreground" title="Yahoo reports this symbol as not found / delisted">del</span>}
          </td>
          <td className="px-2 py-1 text-muted-foreground max-w-[180px] truncate">{row.name}</td>
          {isGlobal && <td className="px-2 py-1 text-muted-foreground whitespace-nowrap">{row.nation || "—"}</td>}
          <td className="px-2 py-1 text-muted-foreground">{row.sector}</td>
          <td className="px-2 py-1 text-muted-foreground">{row.subsector}</td>
          {groupBy !== "bucket" && <td className="px-2 py-1">{bucketName(row.bucket)}</td>}
          <td className="px-2 py-1 text-right font-bold">{fmtUsdMM(row.medianMM)}</td>
          <td className="px-2 py-1 text-right text-muted-foreground whitespace-nowrap">{fmtUsdMM(row.meanMM)}{row.advSource === "snapshot" && <span className="ml-1 px-1 rounded text-[9px] bg-amber-500/15 text-amber-300" title="FactSet snapshot mean $ ADV — the nightly live Yahoo figure isn't available for this name yet" data-testid={`liqcap-snap-${row.ticker}`}>snap</span>}</td>
          <td className="px-2 py-1 text-right text-muted-foreground">{fmtUsdMM(row.p25MM)}</td>
          <td className="px-2 py-1 text-right font-bold">{row.maxPosPct == null ? "—" : `${row.maxPosPct.toFixed(2)}%`}</td>
          <td className="px-2 py-1 text-right text-muted-foreground">{fmtUsdMM(row.maxPosMM)}</td>
          <td className="px-2 py-1 text-right">{fmtDays(row.exitDays)}</td>
        </tr>
  );
}
