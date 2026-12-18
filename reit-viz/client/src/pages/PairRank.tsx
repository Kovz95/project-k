// Pair Rank — force-rank the universe from the pair charts alone.
//
// Every unordered pair in scope (60 names → 1,770 pairs) is scored by a judge
// ("what are you actually looking for?" — ride relative strength / fade the
// extreme / catch the break / relative value / custom composite) into a signed
// verdict s(A,B); the antisymmetric matrix is aggregated to a 1..N order; and
// the non-transitive residual (cyclic triangles, pairs the order overrules) is
// shown and clickable instead of hidden. Compute runs in Web Workers
// (workers/pairRank.worker.ts, kernel lib/pairRank.ts); aggregation and the
// triangle census run on the main thread (µs at N=60).
// See docs/pair-rank-plan.md.
import { formatMoment } from "@/lib/timeFormat";
import { useTimeView } from "@/lib/timeZone";
import { GlobalPickButton } from "@/components/GlobalTickerPicker";
import { usePersistedExpanded } from "@/lib/usePersistedExpanded";
import { visibleLevelsOf } from "@/lib/classTaxonomy";
import { useState, useMemo, useEffect, useRef, useCallback, Fragment } from "react";
import { useQuery } from "@tanstack/react-query";
import { getTickers, isPercentMetric, type TickerMeta, type TimeValue } from "@/lib/dataService";
import { useUniverse } from "@/lib/universeContext";
import { useGroupScope, type SerializedGroupScope } from "@/lib/useGroupScope";
import { inSelection, scopeLabel, type ScopeRow } from "@/lib/groupScope";
import { useBasketOutsiders } from "@/lib/basketMembers";
import { GroupScopeControl } from "@/components/GroupScopeControl";
import { SourceToggle } from "@/components/SourceToggle";
import { CanvasMatrix, matrixCellRgb, matrixEmptyRgb } from "@/components/CanvasMatrix";
import { useResolvedTheme } from "@/lib/theme";
import { useBasketScope, BasketScopeSelect } from "@/components/BasketScopeSelect";
import { useTickerClassFilter, ClassFilterRow, serializeClassFilters, deserializeClassFilters } from "@/components/ClassificationFilters";
import { useWorkspaceTab } from "@/lib/workspaceContext";
import { usePersistedState } from "@/lib/persistedState";
import { useRunResultsState } from "@/lib/runResultsState";
import { createSweepPool, type SweepPool } from "@/lib/sweepPool";
import { loadServerPref, saveServerPref } from "@/lib/serverPrefs";
import { hydrateRankings, rankingSummaries, resolveLegacyId, useRankingsBlob } from "@/lib/rankingsStore";
import { PagePresets } from "@/components/PagePresets";
import { useUniversePin } from "@/lib/universePin";
import { UniversePinBanner } from "@/components/UniversePinBanner";
import { useTableSort, SortHeader } from "@/lib/useTableSort";
import { ColHead } from "@/components/ColHead";
import { PRK_RANK, PRK_RANK_SECTIONS, PRK_CALLS, PRK_VAL, prkRungCol, prkJudgeCol, colOf, type PrkRankCtx, type PrkValCtx } from "@/lib/pairRankColumns";
import { useLiveCourses, liveCourseFor } from "@/lib/liveCourse";
import { CourseBadge, CourseRest, courseShare, COURSE_HEADER, REST_HEADER, COURSE_FILTER_LABEL, REST_FILTER_LABEL, courseHint, restHint } from "@/components/CourseBadge";
import { DirectionBadge, directionSort, directionCsv, directionFilterColumn } from "@/components/DirectionBadge";
import { useAbsDirection } from "@/lib/useAbsDirection";

/** Course column hover (text from components/CourseBadge, P1.8). */
const PRK_COURSE_HINT = courseHint("The name's strongest live Seasonal Patterns window on the side this ranking favours (top half of the run / its group → bullish, bottom half → bearish)");
import { useCollapsedGroups } from "@/lib/useCollapsedGroups";
import { useColumnFilters, type FilterColumn } from "@/lib/columnFilters";
import { ColumnFilterBar, ColumnFilterButton } from "@/components/ColumnFilter";
import { navigateToPairs } from "@/lib/navigateToPairs";
import { PairDetailCharts } from "@/components/pairs/PairDetailCharts";
import type { PairChartFreq } from "@/components/pairs/MiniChart";
import { PairRatiosTab } from "@/components/pairRank/PairRatiosTab";
import { PairSetupsTab, loadSetupsSettings, normalizeSetupsSettings, type SetupsSettings } from "@/components/pairRank/PairSetupsTab";
import { PairMaStrip, loadPairMaCfg } from "@/components/pairs/PairMaStrip";
import { normalizePairMaCfg, type PairMaCfg } from "@/lib/pairMaState";
import type { ActiveIndicators } from "@/components/ChartPane";
import { analyzeConviction, compareRankings } from "@/lib/convictionGraph";
import { stashWeeklyRanksImport, type WeeklyRanksImport } from "@/lib/pairRankHandoff";
import { createWallFromTickers } from "@/lib/walls";
import { LayoutGrid as WallIcon } from "lucide-react";
import { catalogJudges, catalogJudgeCandidates, CATALOG_JUDGE_PREFIX, catalogSignalOf, catalogPresetParams } from "@/lib/pairRankCatalog";
import { pipeJudgesFor, isLegPipeMetric, pipeSpec, resolvePipeSpecs, sourceLabel, STARTER_JUDGES, type IndicatorPipe, type PipeJudgeDef } from "@/lib/pairRankPipe";
import { loadLegPipeCloses } from "@/lib/pairRankPipeLoad";
import { takeBuilderPipe, PAIR_RANK_BUILDER_EVENT } from "@/lib/pairRankChartsHandoff";
import { JudgeBuilder, type SavedJudge, type PreviewData } from "@/components/pairRank/JudgeBuilder";
import {
  JUDGES, JUDGE_PRESETS, getPreset, getJudge, buildPanel, pairCount, pairAt, scorePairChunk, assembleMatrix, applyOverrides,
  aggregate, orderByScore, nameStats, triangleCensus, orderConflicts, strongestCalls, judgeHash, scopeHash,
  rebalanceIndices, scorePairsAtDates, walkForwardEval, alignPanelTo, pairWalkForwardEval, FREQUENCIES, FREQ_LABEL, freqCal, horizonLabel,
  RUNG_ORDER, LADDER_RULES, DEFAULT_LADDER, sortRungs, ladderLabel, combineRungs, BARS_PER_SESSION, type LadderCfg, type LadderRule,
  combineValidateRungs, hourlyEndIdxFor, alignmentBuckets, ALIGN_BUCKETS, type AlignBucketResult,
  rungSpecs, ladderPresetLabel, classicPresets, PRESET_SHORT, deriveResult, triangleCensusBits, stitchTile, LARGE_RUN_LEGS, type DerivedCore, type Panel,
  partitionLegs, groupPairCount, subMatrix, stitchGroupChunks, stitchValidateResults, aggregateGrouped, pairingKey, WITHIN_CONF_MIN, DEFAULT_PAIRING, basisKey, type BasisMode,
  distinctJudgeSeries, judgeSeriesKey, extraPanelsFor, JUDGE_FAMILY_LABELS, memberMatrix, memberValidate, GATE_TARGETS, isGateSpec, type JudgeSeries, type GateTarget,
  COMBINE_RULES, DEFAULT_COMBINE, rankMeanFromParts, setMatrixFromPairs, selfCheckAntisymmetry, buildFitRows, fitMemberWeights, type CombineCfg, type SelfCheckResult, type FitWeightsResult,
  type JudgeSpec, type Frequency, type Aggregation, type ChunkPayload, type ChunkResult, type VerdictMatrix, type Override, type Triangle, type TriangleCensus,
  type ValidatePayload, type ValidateResult, type WalkForwardResult, type PairWFResult, type Pairing, type PairGroup,
} from "@/lib/pairRank";
import { useClassTaxonomy, visibleClassKey, type ClassKey } from "@/lib/classLevels";
import { PairLevelValidation, VH } from "@/components/pairRank/PairLevelValidation";
import { loadPairSeries, sessionCloses, fmtAxisKey, hourlyBasisOk, HOURLY_BASIS_NOTE } from "@/lib/pairRankSeries";
import { startBulkLoad, legSeries, RunCancelled, type BulkLoad } from "@/lib/pairRankBulk";
import { loadBars } from "@/lib/yahooBars";
import { TableWindow, SpacerRow } from "@/components/TableWindow";
import { AlertMeButton } from "@/components/AlertMeButton";
import { PairRankTriangle, type TrianglePair } from "@/components/pairRank/PairRankTriangle";
import { PairRankMatrix } from "@/components/pairRank/PairRankMatrix";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import MetricPicker from "@/components/MetricPicker";
import { Hinted, HintExplainer } from "@/components/Hinted";
import { OpenInChartsButton } from "@/components/OpenInChartsButton";
import { PairBookPanel } from "@/components/pairRank/PairBookPanel";
import { bookSnapshot, type BookSnap } from "@/lib/pairBook";
import { PRK_HINTS } from "@/lib/hints/pairRank"; // importing also registers the prk-* hint catalog (docs/control-hints-plan.md)
import { Swords, Play, Square, Download, ExternalLink, X, AlertTriangle, Check, ChevronDown, ChevronRight, Trophy, Repeat, Trash2, Plus, Loader2, GitCompareArrows } from "lucide-react";
import { ValuationAsOfChip, ValuationRowMark } from "@/components/ValuationAsOf";
import { asOfCsvCols, useValuationAsOf } from "@/lib/valuationAsOf";
import { onDataCleared } from "@/lib/dataCaches";

// ─── Constants / types ──────────────────────────────────────────────────────

/** Past this many legs a run skips the per-pair text, which would dwarf the scores,
 *  scores in tiles, and works its results out on a worker. */
const LEAN_RUN_LEGS = LARGE_RUN_LEGS;
/** Legs per block. A tile job carries two blocks, so it stays a few MB at any run size. */
const TILE_LEGS = 64;
/** Past this the matrix draws on a canvas. */
const MATRIX_TABLE_LEGS = 120;
const NO_CENSUS: TriangleCensus = { triples: 0, decided: 0, cyclic: 0, consistency: 1, top: [] };
const GROUP_SCOPE_KEY = "reit-viz:pair-rank:group-scope-v1";
/** Judge families that read workbook metrics; price-only legs have none. */
const NON_PRICE_FAMILIES = new Set<string>(["value", "estimates", "event"]);
const CFG_KEY = "reit-viz:pair-rank:config-v1";
const LEGS_KEY = "reit-viz:pair-rank:legs-v1";
/** Extra judges a set of specs needs: the screener catalog + their builder pipes (lib/pairRankPipe). */
function judgeExtras(specs: JudgeSpec[]): Record<string, import("@/lib/pairRank").JudgeDef> {
  return { ...catalogJudges(), ...pipeJudgesFor(specs) };
}
const basisLabelOf = (basis: string): string => (basis === "close" ? "price" : basis);
const needsExtras = (specs: JudgeSpec[]): boolean => specs.some((s) => s.id.startsWith(CATALOG_JUDGE_PREFIX) || s.id.startsWith("pipe:"));

const RESULTS_KEY = "reit-viz:pair-rank:results-v1";
const OVERRIDES_KEY = "reit-viz:pair-rank:overrides";
const SNAPSHOTS_KEY = "reit-viz:pair-rank:snapshots";
/** Named custom composites (judges + combine rule), a server-pref library shared across scopes and devices (composite plan C6). */
const COMPOSITES_KEY = "reit-viz:pair-rank:composites";
/** Custom builder judges library (docs/pair-rank-judge-builder-plan.md §3.5). Composites store copies. */
const JUDGES_LIB_KEY = "reit-viz:pair-rank:judges";
interface SavedComposite { id: string; name: string; specs: JudgeSpec[]; combine?: CombineCfg; savedAt: string; }

const BASIS_OPTIONS: { value: string; label: string }[] = [
  { value: "close", label: "Price" },
  { value: "P/FFO (FY1)", label: "P/FFO FY1" },
  { value: "P/AFFO (FY1)", label: "P/AFFO FY1" },
  { value: "P/E (FY1)", label: "P/E FY1" },
  { value: "EV/EBITDA (FY1)", label: "EV/EBITDA FY1" },
];

// Suggested labels only — the basis picker offers EVERY metric in the universe
// (any series both legs carry); legs without the series are dropped per run.
const BASIS_LABELS: Record<string, string> = Object.fromEntries(BASIS_OPTIONS.map((b) => [b.value, b.label]));

type GroupLevel = "none" | "economy" | "sector" | "subsector" | "industryGroup" | "industry" | "subindustry";
const GROUP_LEVELS: Array<{ value: GroupLevel; label: string }> = [
  { value: "none", label: "No grouping" }, { value: "economy", label: "Economy" }, { value: "sector", label: "Sector" },
  { value: "subsector", label: "Subsector" }, { value: "industryGroup", label: "Industry Group" }, { value: "industry", label: "Industry" }, { value: "subindustry", label: "Subindustry" },
];

interface PairRankConfig {
  presetId: string;
  customSpecs: JudgeSpec[];
  aggregation: Aggregation;
  tau: number;
  confMin: number;
  freq: Frequency;
  basis: string;
  minBars: number;
  groupBy: GroupLevel;
  /** All pairs in scope, or only pairs sharing a classification value (docs/pair-rank-by-classification-plan.md). */
  pairing: Pairing;
  /** Within-group result view: one block per group, or the POOLED individual ranking (by within-group percentile). */
  rankView: "group" | "pooled";
  /** All-pairs result: also show each name's rank inside its <level> group and the pooled rank
   *  (every group's tournament is a sub-matrix of the full verdict matrix — no extra scoring). */
  rankColsLevel: GroupLevel;
  /** How the two legs' basis series become one pair series: "ratio" x = ln(A/B)
   *  (positive values), "spread" x = A − B (additive metrics, any sign), or
   *  "auto" = spread for %-type metrics, ratio otherwise. */
  basisMode: "auto" | BasisMode;
  /** Rank tab: one extra column per composite member with that judge's OWN 1..N rank (from the stored per-judge votes). */
  showJudgeRanks: boolean;
  /** How the members' votes combine (plan C3). */
  combine: CombineCfg;
  /** single = one compute frequency (`freq`); ladder = one verdict per rung, combined top-down (docs/pair-rank-mtf-plan.md). */
  mode: "single" | "ladder";
  ladder: LadderCfg;
  /** Weekly / monthly bars: include the forming (incomplete) period. Default false = closed bars only. */
  partial: boolean;
}
const DEFAULT_CFG: PairRankConfig = {
  presetId: "trend", customSpecs: JUDGE_PRESETS[0].specs, aggregation: "mean", tau: 0.1, confMin: 0.5, freq: "daily", basis: "close", minBars: 126, groupBy: "none",
  pairing: DEFAULT_PAIRING, rankView: "group", rankColsLevel: "none", basisMode: "auto", showJudgeRanks: false, combine: DEFAULT_COMBINE,
  mode: "single", ladder: DEFAULT_LADDER, partial: false,
};
const PAIRING_LEVELS = GROUP_LEVELS.filter((g) => g.value !== "none") as Array<{ value: ClassKey; label: string }>;

type NumList = number[] | Float32Array;
const asF32 = (a: NumList): Float32Array => (a instanceof Float32Array ? a : Float32Array.from(a));

interface RunResult {
  legs: string[];
  n: number;
  /** Within-group run: the groups (indices into legs) and what was left out. */
  pairing?: Pairing;
  groups?: PairGroup[];
  skipped?: { small: string[]; unclassified: string[] };
  /** Typed on a large run, which is never persisted. */
  s: NumList;
  conf: NumList;
  parts?: NumList;
  whys?: string[];
  bars: number[] | Uint16Array;
  specs: JudgeSpec[];
  presetId: string;
  presetLabel: string;
  freq: Frequency;
  basis: string;
  /** Top-down ladder run (plan L1): the rungs (top first) and how they combined; `freq` is then the top rung. */
  ladder?: LadderCfg;
  /** Per-rung verdict matrices (n×n, row-major like `s`/`conf`), top rung first. Dropped on slimmed (n > 90) results. */
  rungs?: Array<{ freq: Frequency; s: NumList; conf: NumList; /** Per-pair judge text for this rung (plan L2 detail stack). */ whys?: string[] }>;
  /** n×n: rungs agreeing with the top rung per pair (0 = top undecided). */
  align?: ArrayLike<number>;
  /** Forming W/M bar was included. */
  partial?: boolean;
  /** Absent on older results = ratio. */
  basisMode?: BasisMode;
  /** Combination rule used (absent = weighted mean). */
  combine?: CombineCfg;
  minBars: number;
  judgeHash: string;
  scopeHash: string;
  ranAt: string;
  lastDate: string;
  dateCount: number;
  ms: number;
  dropped: string[];
}

/** `ranks` = within-group rank per name (within-pairing runs only; older snapshots fall back to position in `order`). */
interface Snapshot { id: string; date: string; key: string; presetLabel: string; order: string[]; scores: number[]; ranks?: Record<string, number>; /** Pooled individual rank (within runs). */ pooled?: Record<string, number>; /** Pair Book top pairs (lib/pairBook BookSnap); kept on the latest 30 per key. */ book?: BookSnap; }

type Tab = "rank" | "ratios" | "matrix" | "logic" | "calls" | "validate" | "setups";
const TAB_KEYS: Tab[] = ["rank", "ratios", "matrix", "logic", "calls", "validate", "setups"];
const VAL_TOP_KS = [10, 25];
const ALIGN_BUCKETS_HINT: Record<string, string> = Object.fromEntries(ALIGN_BUCKETS.map((b) => [b.key, b.hint]));
const pct2 = (v: number | null | undefined) => (v === null || v === undefined ? "—" : `${(v * 100).toFixed(2)}%`);
const VAL_NAME_CAP = 3;
interface ValidationEntry {
  label: string; presetId: string; basis: string; aggregation: Aggregation; tau: number; confMin: number; wf: WalkForwardResult; pw: PairWFResult; n: number; ms: number;
  /** Compute frequency of the validated panel (hourly = 60m bars, week-end rebalances, 1W/1M horizons). */
  freq: Frequency;
  /** Within-group validation: group count + level label. */
  groups?: number; level?: string;
  /** Per-member walk-forward (each judge's votes alone, same aggregation) — which member carries the signal. */
  byJudge?: Array<{ label: string; series: string | null; weight: number; sign: 1 | -1; wf: WalkForwardResult }>;
  /** Walk-forward ridge proposal for the voters' weights (plan C4): a suggestion with its own OOS IC, applied only on click. */
  fit?: FitWeightsResult & { specs: JudgeSpec[]; voterIdx: number[] };
  /** Ladder validation (plan L3): the rung set + rule this row scored with ("single:<freq>" rows are one rung alone). */
  ladder?: { label: string; rule: LadderRule | null; rungs: Frequency[] };
  /** Forward pair returns in the top rung's direction, bucketed by lower-rung alignment (the chosen rule's row only). */
  buckets?: AlignBucketResult;
}
const pct1 = (v: number | null | undefined) => (v === null || v === undefined ? "—" : `${(v * 100).toFixed(1)}%`);
const num2 = (v: number | null | undefined) => (v === null || v === undefined ? "—" : v.toFixed(2));

const pairIndex = (n: number, i: number, j: number) => (i < j ? i * n - (i * (i + 1)) / 2 + (j - i - 1) : j * n - (j * (j + 1)) / 2 + (i - j - 1));
const fmtS = (v: number) => `${v >= 0 ? "+" : ""}${v.toFixed(2)}`;
/** Pair series = A/B (ratio basis) or A − B (spread basis), exactly what the judges scored. Hourly inputs are
 *  collapsed to session closes first (the pair charts take business-day keys). */
function pairSeriesOf(a0: TimeValue[], b0: TimeValue[], spread: boolean): TimeValue[] {
  const ca = sessionCloses(a0), cb = sessionCloses(b0);
  const bmap = new Map(cb.map((p) => [p.time, p.value]));
  const out: TimeValue[] = [];
  for (const p of ca) {
    const bv = bmap.get(p.time);
    if (bv === undefined || !Number.isFinite(bv)) continue;
    if (spread) out.push({ time: p.time, value: p.value - bv });
    else if (bv > 0 && p.value > 0) out.push({ time: p.time, value: p.value / bv });
  }
  return out;
}
/** Plan L2: a call's rung verdicts as small signed bars (top rung first; muted when undecided). */
function RungBars({ reads, tau }: { reads: Array<{ freq: Frequency; s: number; decided: boolean }>; tau: number }) {
  return (
    <span className="inline-flex items-end gap-0.5 h-3" title={reads.map((r) => `${FREQ_LABEL[r.freq]} ${fmtS(r.s)}${r.decided ? "" : " (neutral)"}`).join(" · ")} data-testid="prk-rung-bars">
      {reads.map((r, k) => {
        const h = Math.max(2, Math.round(Math.min(1, Math.abs(r.s)) * 12));
        const cls = !r.decided ? "bg-muted-foreground/40" : r.s >= 0 ? "bg-emerald-400" : "bg-rose-400";
        return <span key={k} className="inline-flex flex-col items-center justify-end w-3 h-3" style={{ opacity: Math.abs(r.s) < tau ? 0.5 : 1 }}><span className={`block w-2 rounded-sm ${cls}`} style={{ height: h }} /></span>;
      })}
    </span>
  );
}

// Per-column filters — keys match the sort keys; values in displayed units (% pairs agreeing ×100).
// Labels come from lib/pairRankColumns so the filter chip says what the header says.
function rankFilterColumns(ctx: PrkRankCtx, alt: boolean): FilterColumn<any>[] {
  const L = (k: string) => colOf(PRK_RANK, k, ctx).filterLabel;
  return [
    { key: "delta", type: "num", label: L("delta"), get: (r) => r.delta },
    { key: "ticker", type: "text", label: L("ticker"), get: (r) => r.ticker },
    { key: "name", type: "text", label: L("name"), get: (r) => r.name },
    // Within-group runs (pooled view): the name's group, its rank inside it and the percentile that pools the groups.
    { key: "group", type: "text", label: L("group"), get: (r) => r.group },
    { key: "inGroup", type: "num", label: alt ? L("altInGroup") : L("inGroup"), get: (r) => r.groupRank },
    { key: "pct", type: "num", label: L("pct"), get: (r) => (r.pct == null ? null : r.pct * 100) },
    // All-pairs runs with "rank columns by <level>": the name's group at that level and its pooled rank.
    { key: "altGroup", type: "text", label: L("altGroup"), get: (r) => r.altGroup },
    { key: "pooled", type: "num", label: L("pooled"), get: (r) => r.pooled },
    { key: "score", type: "num", label: L("score"), get: (r) => r.score },
    { key: "wins", type: "num", label: L("wins"), get: (r) => r.wins },
    { key: "losses", type: "num", label: L("losses"), get: (r) => r.losses },
    { key: "neutral", type: "num", label: L("neutral"), get: (r) => r.neutral },
    { key: "margin", type: "num", label: L("margin"), get: (r) => r.margin },
    { key: "agree", type: "num", label: L("agree"), get: (r) => (r.agree == null ? null : r.agree * 100) },
    // Live seasonal window on the side the ranking favours (top half → bullish, bottom half → bearish).
    { key: "course", type: "num", label: COURSE_FILTER_LABEL, get: (r) => r.courseShare },
    { key: "rest", type: "num", label: REST_FILTER_LABEL, get: (r) => r.courseRest },
    // Chart says: the name's own-chart up / down (absolute; lib/useAbsDirection). Same key as the sort.
    directionFilterColumn<any>((r) => r.dir, "chart"),
    // Ladder runs: the header always had a filter button but no column behind it.
    { key: "align", type: "num", label: L("align"), get: (r) => r.align ?? null },
    { key: "best", type: "text", label: L("best"), get: (r) => (r.bestT ? `${r.ticker}/${r.bestT}` : null) },
    { key: "worst", type: "text", label: L("worst"), get: (r) => (r.worstT ? `${r.ticker}/${r.worstT}` : null) },
  ];
}
const CALLS_COLUMNS: FilterColumn<any>[] = [
  { key: "ticker", type: "text", label: colOf(PRK_CALLS, "ticker", undefined).filterLabel, get: (m) => m.ticker },
  { key: "to", type: "num", label: colOf(PRK_CALLS, "to", undefined).filterLabel, get: (m) => m.to },
  { key: "from", type: "num", label: colOf(PRK_CALLS, "from", undefined).filterLabel, get: (m) => m.from },
  { key: "delta", type: "num", label: colOf(PRK_CALLS, "delta", undefined).filterLabel, get: (m) => m.delta },
];
const todayStr = () => new Date().toISOString().slice(0, 10);
const uniq = <T,>(a: T[]) => [...new Set(a)];

// ─── Page ───────────────────────────────────────────────────────────────────

/** `initialTab`: alias entrance (/pair-ratios → the Ratios tab) — wins over the restored tab on that visit. */
export default function PairRank({ initialTab }: { initialTab?: Tab } = {}) {
  const tv = useTimeView();
  // ── Scope ────────────────────────────────────────────────────────────────
  const { universeTickers } = useUniverse();
  const theme = useResolvedTheme(); // matrix colours follow the theme
  const basketScope = useBasketScope("reit-viz:basket-scope:pair-rank");
  // A template's exact saved leg set (lib/universePin); pairs are all combos of it.
  const universePin = useUniversePin();
  const { data: tickersMetaAll } = useQuery({ queryKey: ["/clf-tickers"], queryFn: getTickers });
  const scopedMeta = useMemo(
    () => (tickersMetaAll ?? []).filter((m) => (!universeTickers || universeTickers.has(m.ticker)) && basketScope.inScope(m.ticker)),
    [tickersMetaAll, universeTickers, basketScope.members],
  );
  const { classFilters, setClassFilters, classOptions, filtered } = useTickerClassFilter(scopedMeta);
  // Global swaps the workbook chips for a group. Names go by their listing, and
  // their class fields feed within-group pairing.
  const group = useGroupScope(scopedMeta as ScopeRow[], "prk-scope");
  const global = group.source === "global";
  const [savedScope, setSavedScope] = usePersistedState<Partial<SerializedGroupScope> | null>(GROUP_SCOPE_KEY, null);
  const scopeRestored = useRef(false);
  useEffect(() => {
    if (!scopeRestored.current) { scopeRestored.current = true; group.hydrate(savedScope); return; }
    setSavedScope(group.serialize());
  }, [group.serialize]); // eslint-disable-line react-hooks/exhaustive-deps
  // A selected basket's names outside the workbook run price-only on either source.
  const basketOutside = useBasketOutsiders(basketScope.members, (tickersMetaAll ?? []) as ScopeRow[], group.pool);
  const groupRows = useMemo(() => {
    const outside = inSelection(basketOutside, group.selection).map((m) => ({ label: scopeLabel(m), row: m }));
    if (!global) return outside;
    const inBasket = (m: ScopeRow) => basketScope.inScope(m.ticker) || (!!m.fdsTicker && basketScope.inScope(m.fdsTicker));
    return [...group.rowsWithBasket(!!basketScope.members).filter(inBasket).map((m) => ({ label: m.inWorkbook ? m.ticker : scopeLabel(m), row: m })), ...outside];
  }, [global, group.members, group.rowsWithBasket, group.selection, basketOutside, basketScope.members, basketScope.inScope]);
  const metaMap = useMemo(() => {
    const m = new Map<string, any>((tickersMetaAll ?? []).map((x) => [x.ticker, x]));
    for (const g of groupRows) if (!m.has(g.label)) m.set(g.label, g.row);
    // Pinned legs that left the group still classify for within-group pairing.
    if (universePin.exact) for (const r of group.pool) { const l = r.inWorkbook ? r.ticker : scopeLabel(r); if (!m.has(l)) m.set(l, r); }
    return m;
  }, [tickersMetaAll, groupRows, universePin.exact, group.pool]);
  const workbookLegs = useMemo(() => new Set((tickersMetaAll ?? []).map((x) => x.ticker)), [tickersMetaAll]);
  const [legEdits, setLegEdits] = usePersistedState<{ extras: string[]; removed: string[] }>(LEGS_KEY, { extras: [], removed: [] });
  const [addText, setAddText] = useState("");
  const liveLegsAll = useMemo(() => {
    const removed = new Set(legEdits.removed);
    const picked = global ? groupRows.map((g) => g.label) : [...filtered.map((t) => t.ticker), ...groupRows.map((g) => g.label)];
    return uniq([...picked, ...legEdits.extras]).filter((t) => !removed.has(t)).sort();
  }, [filtered, legEdits, global, groupRows]);
  // Exact saved list: legs run on price like typed extras, so every saved name is a leg.
  const legsAll = useMemo(
    () => (universePin.exact && universePin.tickers ? uniq([...universePin.tickers]).sort() : liveLegsAll),
    [universePin.exact, universePin.tickers, liveLegsAll],
  );

  // ── Config ───────────────────────────────────────────────────────────────
  const [cfgRaw, setCfg] = usePersistedState<PairRankConfig>(CFG_KEY, DEFAULT_CFG);
  // A config saved by an older build (or a partial one) lacks newer fields — fill from the defaults on read.
  const cfg: PairRankConfig = useMemo(() => ({ ...DEFAULT_CFG, ...(cfgRaw ?? {}) }), [cfgRaw]);
  const patch = (p: Partial<PairRankConfig>) => setCfg((prev) => ({ ...DEFAULT_CFG, ...prev, ...p }));

  // ── Pairing (all pairs vs within a classification level) ─────────────────
  // The config key is shared across data modes, so a level saved under FactSet
  // (6 RBICS levels) is mapped onto the loaded vendor's visible levels here
  // (BICS: subsector → industryGroup, old "supersector" → broadest).
  const workbookTax = useClassTaxonomy();
  const tax = global ? group.taxonomy : workbookTax;
  const pairing: Pairing = useMemo(() => {
    const p = cfg.pairing ?? DEFAULT_PAIRING;
    if (p.mode !== "within") return DEFAULT_PAIRING;
    return { mode: "within", level: visibleClassKey(p.level, tax), minGroup: Math.max(2, Math.floor(p.minGroup || 2)) };
  }, [cfg.pairing, tax]);
  const within = pairing.mode === "within";
  const pairingLevel: ClassKey | null = within ? (pairing as { level: string }).level as ClassKey : null;
  const groupOf = useCallback((t: string) => (pairingLevel ? String((metaMap.get(t) as any)?.[pairingLevel] ?? "") : ""), [metaMap, pairingLevel]);
  // In within mode cost is Σ C(n_g,2), not C(N,2); names in groups below the
  // minimum or without a value at the level are left out.
  const scope = useMemo(() => {
    if (!within) return { legs: legsAll, partition: null as ReturnType<typeof partitionLegs> | null };
    const minGroup = (pairing as { minGroup: number }).minGroup;
    const pre = partitionLegs(legsAll, groupOf, minGroup);
    const kept = pre.groups.flatMap((g) => g.idx.map((i) => legsAll[i])).sort();
    return { legs: kept, partition: partitionLegs(kept, groupOf, minGroup) };
  }, [legsAll, within, pairing, groupOf]);
  const legs = scope.legs;
  const priceOnlyLegs = useMemo(() => legs.filter((l) => !workbookLegs.has(l)).length, [legs, workbookLegs]);
  const scopeSkipped = useMemo(() => {
    if (!within) return { small: [] as string[], unclassified: [] as string[] };
    const inLegs = new Set(legs);
    return { small: legsAll.filter((t) => !inLegs.has(t) && groupOf(t)), unclassified: legsAll.filter((t) => !groupOf(t)) };
  }, [within, legs, legsAll, groupOf]);
  const pairingLevelLabel = pairingLevel ? tax.label(pairingLevel) : "";
  /** Confidence floor actually applied: cross-group "no pair" cells carry conf 0 and must never count as decided. */
  const effConfMin = within ? Math.max(cfg.confMin, WITHIN_CONF_MIN) : cfg.confMin;
  const groupCount = scope.partition?.groups.length ?? 0;
  const P = within && scope.partition ? groupPairCount(scope.partition.groups) : pairCount(legs.length);
  const canRun = (within ? groupCount >= 1 : legs.length >= 3) && (cfg.mode !== "ladder" || sortRungs(cfg.ladder?.rungs ?? DEFAULT_LADDER.rungs).length >= 2);
  const preset = getPreset(cfg.presetId);
  const rawSpecs: JudgeSpec[] = cfg.presetId === "custom" ? cfg.customSpecs : (preset?.specs ?? JUDGE_PRESETS[0].specs);
  const presetLabel = cfg.presetId === "custom" ? "Custom composite" : (preset?.label ?? "");
  const [showJudgeEditor, setShowJudgeEditor] = useState(false);
  const choosePreset = (id: string) => {
    const p = getPreset(id);
    if (!p) { patch({ presetId: "custom", customSpecs: activeSpecs.map((s) => ({ ...s, params: { ...(s.params ?? {}) } })) }); setShowJudgeEditor(true); return; }
    patch({ presetId: id, tau: p.tau, confMin: p.confMin, basis: p.basis === "multiple" ? (cfg.basis === "close" ? "P/FFO (FY1)" : cfg.basis) : "close" });
  };
  // Ratio vs spread: auto = spread for %-type metrics (yields, growth, margins — any sign), ratio otherwise.
  const effBasisMode: BasisMode = cfg.basisMode === "ratio" || cfg.basisMode === "spread" ? cfg.basisMode : isPercentMetric(cfg.basis) ? "spread" : "ratio";
  // Builder judges re-derive their own series for this run (run basis in another ratio/spread mode, a metric, per-leg panels).
  const activeSpecs: JudgeSpec[] = useMemo(() => resolvePipeSpecs(rawSpecs, cfg.basis, effBasisMode), [rawSpecs, cfg.basis, effBasisMode]);
  const combineCfg: CombineCfg = { ...DEFAULT_COMBINE, ...(cfg.combine ?? {}) };
  /** Ladder in play (≥ 2 distinct rungs, top first) or null in single mode. */
  const effLadder: LadderCfg | null = useMemo(() => {
    if (cfg.mode !== "ladder") return null;
    const rungs = sortRungs(cfg.ladder?.rungs ?? DEFAULT_LADDER.rungs);
    return rungs.length >= 2 ? { rungs, rule: cfg.ladder?.rule ?? "ladder", ...(cfg.ladder?.presets ? { presets: cfg.ladder.presets } : {}) } : null;
  }, [cfg.mode, cfg.ladder]);
  /** Frequency the run is keyed under: the top rung of a ladder, else the single frequency. */
  const effFreq: Frequency = effLadder ? effLadder.rungs[0] : cfg.freq;
  const needHourly = effLadder ? effLadder.rungs.includes("hourly") : cfg.freq === "hourly";
  const usesPeriods = effLadder ? effLadder.rungs.some((f) => f === "weekly" || f === "monthly") : cfg.freq === "weekly" || cfg.freq === "monthly";
  // Price-only legs have no multiples, estimates or event data, so a run that
  // needs them would rank those names on nothing. Say so rather than run.
  const priceGate = useMemo(() => {
    const cat = judgeExtras(activeSpecs);
    const needs = activeSpecs.map((s) => getJudge(s.id, cat)).filter((j) => j && NON_PRICE_FAMILIES.has(j.family)).map((j) => j!.label);
    if (cfg.basis !== "close") return `Price-only names have no "${cfg.basis}". Set the basis to close or use Workbook.`;
    return needs.length ? `Price-only names can't be judged on ${[...new Set(needs)].join(", ")}. Pick a price judge or use Workbook.` : null;
  }, [activeSpecs, cfg.basis]);
  const currentJudgeHash = judgeHash(activeSpecs, effFreq, basisKey(cfg.basis, effBasisMode), cfg.minBars, combineCfg, effLadder, cfg.partial);
  const currentScopeHash = scopeHash(legs, pairingKey(pairing));

  // ── Results (never through usePersistedState — see lib/runResultsState) ──
  const { results, setResults, persistResults } = useRunResultsState<RunResult>(RESULTS_KEY, (rows) =>
    rows.map((r) => (r.n > 90 ? { ...r, parts: undefined, whys: undefined, rungs: undefined } : r)),
  );
  const result: RunResult | null = results[0] ?? null;
  const closesRef = useRef<Map<string, TimeValue[]>>(new Map());
  /** Ladder runs with an H rung keep the 60m closes apart from the daily basis (closesRef feeds the charts). */
  const hourlyClosesRef = useRef<Map<string, TimeValue[]>>(new Map());
  const [closesVersion, setClosesVersion] = useState(0);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<{ phase: "load" | "score"; done: number; total: number } | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const cancelRef = useRef(false);
  // The scoring pool, kept between runs (two idle minutes at most): its workers start the alert engine once
  // (onEngine, one indicator library step 4 part 3), not once a run. A run that doesn't finish ends its pool.
  const keptPool = useRef<{ pool: SweepPool; timer: ReturnType<typeof setTimeout> } | null>(null);
  const takePool = useCallback((): SweepPool => {
    const k = keptPool.current;
    keptPool.current = null;
    if (k) {
      clearTimeout(k.timer);
      if (k.pool.healthy) return k.pool;
      k.pool.terminate();
    }
    return createSweepPool(() => new Worker(new URL("../workers/pairRank.worker.ts", import.meta.url), { type: "module" }));
  }, []);
  const keepPool = useCallback((p: SweepPool) => {
    if (!p.healthy) { p.terminate(); return; }
    const timer = setTimeout(() => { if (keptPool.current?.pool === p) { keptPool.current = null; p.terminate(); } }, 120_000);
    keptPool.current = { pool: p, timer };
  }, []);
  useEffect(() => () => {
    const k = keptPool.current;
    keptPool.current = null;
    if (k) { clearTimeout(k.timer); k.pool.terminate(); }
  }, []);

  const stale = !!result && (result.judgeHash !== currentJudgeHash || result.scopeHash !== currentScopeHash);

  // ── Overrides (server-synced, keyed by scope+judge) ──────────────────────
  const [overridesAll, setOverridesAll] = useState<Record<string, Override[]>>({});
  const ovHydrated = useRef(false);
  useEffect(() => {
    let cancelled = false;
    void loadServerPref<Record<string, Override[]>>(OVERRIDES_KEY).then((v) => { if (!cancelled) { if (v && typeof v === "object") setOverridesAll(v); ovHydrated.current = true; } });
    return () => { cancelled = true; };
  }, []);
  useEffect(() => { if (ovHydrated.current) saveServerPref(OVERRIDES_KEY, overridesAll); }, [overridesAll]);
  const resultKey = result ? `${result.scopeHash}:${result.judgeHash}` : "";
  const overrides = useMemo(() => (result ? overridesAll[resultKey] ?? [] : []), [overridesAll, resultKey, result]);
  const setOverride = (a: string, b: string, dir: 1 | -1) =>
    setOverridesAll((prev) => ({ ...prev, [resultKey]: [...(prev[resultKey] ?? []).filter((o) => !((o.a === a && o.b === b) || (o.a === b && o.b === a))), { a, b, dir }] }));
  const removeOverride = (a: string, b: string) =>
    setOverridesAll((prev) => ({ ...prev, [resultKey]: (prev[resultKey] ?? []).filter((o) => !((o.a === a && o.b === b) || (o.a === b && o.b === a))) }));

  // ── Snapshots (server-synced; one per day per scope+judge) ───────────────
  const [snapshots, setSnapshots] = useState<Snapshot[]>([]);
  const snapHydrated = useRef(false);
  useEffect(() => {
    let cancelled = false;
    void loadServerPref<Snapshot[]>(SNAPSHOTS_KEY).then((v) => { if (!cancelled) { if (Array.isArray(v)) setSnapshots(v); snapHydrated.current = true; } });
    return () => { cancelled = true; };
  }, []);
  useEffect(() => { if (snapHydrated.current) saveServerPref(SNAPSHOTS_KEY, snapshots); }, [snapshots]);
  const [compareId, setCompareId] = useState("");
  const [compareWr, setCompareWr] = useState("");

  // ── Derived: matrix → order → stats → residual ───────────────────────────
  const matrix: VerdictMatrix | null = useMemo(() => {
    if (!result) return null;
    const raw: VerdictMatrix = { n: result.n, s: asF32(result.s), conf: asF32(result.conf) };
    return applyOverrides(raw, result.legs, overrides);
  }, [result, overrides]);
  const largeResult = !!result && result.n > LEAN_RUN_LEGS;
  const smallDerived = useMemo(() => {
    if (!result || !matrix || largeResult) return null;
    const core = deriveResult(matrix, result.groups, result.legs, cfg.aggregation, cfg.tau, effConfMin, (m) => triangleCensus(m, cfg.tau, effConfMin, 1));
    return { ...core, census: triangleCensus(matrix, cfg.tau, effConfMin, 300) };
  }, [result, matrix, largeResult, cfg.aggregation, cfg.tau, effConfMin]);
  // A large run works this out on a worker: ranks first, then the census.
  const [largeDerived, setLargeDerived] = useState<(DerivedCore & { census: TriangleCensus }) | null>(null);
  /** Census share done, 0 to 1; null when not running. */
  const [censusProgress, setCensusProgress] = useState<number | null>(null);
  const [censusError, setCensusError] = useState<string | null>(null);
  const pendingSnapshot = useRef<((core: DerivedCore) => void) | null>(null);
  useEffect(() => {
    setLargeDerived(null); setCensusProgress(null); setCensusError(null);
    if (!result || !matrix || !largeResult) return;
    const worker = new Worker(new URL("../workers/pairRankDerive.worker.ts", import.meta.url), { type: "module" });
    worker.onerror = (e) => { setCensusProgress(null); setCensusError(e.message || "Worker failed."); };
    worker.onmessage = (e: MessageEvent) => {
      const msg = e.data;
      if (msg.type === "derived") {
        setLargeDerived({ ...msg.core, census: NO_CENSUS });
        setCensusProgress(0);
        pendingSnapshot.current?.(msg.core); pendingSnapshot.current = null;
      } else if (msg.type === "censusProgress") setCensusProgress(msg.fraction);
      else if (msg.type === "census") { setLargeDerived((d) => (d ? { ...d, census: msg.census } : d)); setCensusProgress(null); worker.terminate(); }
      else if (msg.type === "error") { setCensusProgress(null); setCensusError(msg.error); worker.terminate(); }
    };
    worker.postMessage({ type: "derive", n: matrix.n, s: matrix.s, conf: matrix.conf, groups: result.groups, legs: result.legs, aggregation: cfg.aggregation, tau: cfg.tau, confMin: effConfMin });
    return () => worker.terminate();
  }, [result, matrix, largeResult, cfg.aggregation, cfg.tau, effConfMin]);
  const derived = largeResult ? largeDerived : smallDerived;
  /** Within-group result shown as the pooled individual ranking (by within-group percentile). */
  const pooled = !!result?.groups && cfg.rankView === "pooled";
  // All-pairs result + "rank columns by <level>": in-scope rank 1..N PLUS each
  // name's rank inside its group and the pooled rank, from the same run — every
  // group's tournament is a sub-matrix of the full verdict matrix.
  const rankColsLevel: ClassKey | null = result && !result.groups && cfg.rankColsLevel && cfg.rankColsLevel !== "none" ? visibleClassKey(cfg.rankColsLevel, tax) : null;
  const altRanks = useMemo(() => {
    if (!result || !matrix || !rankColsLevel) return null;
    const part = partitionLegs(result.legs, (t) => String((metaMap.get(t) as any)?.[rankColsLevel] ?? ""), 2);
    if (!part.groups.length) return null;
    const floor = Math.max(cfg.confMin, WITHIN_CONF_MIN);
    const ga = aggregateGrouped(matrix, part.groups, result.legs, cfg.aggregation, cfg.tau, floor);
    const labelOf = new Array<string>(result.n).fill("");
    const sizeOf = new Map<string, number>();
    const info = part.groups.map((g) => {
      g.idx.forEach((i) => { labelOf[i] = g.label; }); sizeOf.set(g.label, g.idx.length);
      const sub = subMatrix(matrix, g.idx);
      const c = g.idx.length <= LEAN_RUN_LEGS ? triangleCensus(sub, cfg.tau, floor, 1) : triangleCensusBits(sub, cfg.tau, floor, 1);
      return { label: g.label, size: g.idx.length, pairs: pairCount(g.idx.length), consistency: c.consistency, cyclic: c.cyclic, decided: c.decided };
    });
    return { ...ga, labelOf, sizeOf, info, groups: part.groups, skipped: part.skipped };
  }, [result, matrix, rankColsLevel, metaMap, cfg.aggregation, cfg.tau, cfg.confMin]);
  /** Pooled individual order of whichever grouping is in play (within run, or rank-columns on an all-pairs run). */
  const pooledOrderIdx: number[] | null = result?.groups ? (derived?.pooledOrder ?? null) : (altRanks?.pooledOrder ?? null);
  const pooledLevelLabel = result?.groups ? tax.label((result.pairing as { level: string }).level) : rankColsLevel ? tax.label(rankColsLevel) : "";
  /** Extra rank-table columns: pooled view (Group / In group / Pct), rank-columns (Group / Group # / Pooled #), or within by-group (Pooled #). */
  // Per-judge rank columns: every member's own verdict matrix comes straight
  // out of the stored parts (memberMatrix), aggregated the same way as the
  // composite — global rank in all-pairs mode, within-group (or pooled) rank
  // in within mode. Unavailable on slimmed results (n > 90 drops the parts).
  const judgeRanks = useMemo(() => {
    if (!result || !result.parts || result.parts.length !== pairCount(result.n) * result.specs.length) return null;
    const cat = judgeExtras(result.specs);
    // Gates never vote (their parts are 0) — only the voters get a column.
    const voters = result.specs.map((sp, k) => ({ sp, k })).filter(({ sp }) => !isGateSpec(sp, cat));
    if (voters.length < 2) return null;
    const labels = voters.map(({ sp }) => { const def = getJudge(sp.id, cat); return { label: def?.label ?? sp.id, series: sp.pipe ? sourceLabel(sp.pipe, basisLabelOf(cfg.basis)) : sp.series ? judgeSeriesKey(sp.series) : null, weight: sp.weight, sign: sp.sign }; });
    const rank: number[][] = voters.map(({ k }) => {
      const m = memberMatrix(result.n, result.parts!, result.specs.length, k, result.conf);
      if (result.groups) {
        const ga = aggregateGrouped(m, result.groups, result.legs, cfg.aggregation, cfg.tau, effConfMin);
        return pooled ? ga.pooledRank : ga.groupRank;
      }
      const sc = aggregate(m, cfg.aggregation, cfg.tau, effConfMin);
      const r = new Array<number>(result.n).fill(0); orderByScore(sc, result.legs).forEach((i, pos) => { r[i] = pos + 1; });
      return r;
    });
    return { labels, rank };
  }, [result, cfg.aggregation, cfg.tau, effConfMin, pooled]);
  const showJR = !!judgeRanks && !!cfg.showJudgeRanks;
  // Ladder run: each rung's OWN rank from its stored matrix (same aggregation, no extra
  // scoring) + the name's mean alignment over its top-decided pairs.
  const rungRanks = useMemo(() => {
    if (!result || !result.rungs || !result.align) return null;
    const n = result.n;
    const rank = result.rungs.map((rg) => {
      const m: VerdictMatrix = { n, s: asF32(rg.s), conf: asF32(rg.conf) };
      if (result.groups) {
        const ga = aggregateGrouped(m, result.groups, result.legs, cfg.aggregation, cfg.tau, effConfMin);
        return pooled ? ga.pooledRank : ga.groupRank;
      }
      const sc = aggregate(m, cfg.aggregation, cfg.tau, effConfMin);
      const r = new Array<number>(n).fill(0); orderByScore(sc, result.legs).forEach((i, pos) => { r[i] = pos + 1; });
      return r;
    });
    const align = new Array<number | null>(n).fill(null);
    for (let i = 0; i < n; i++) { let sum = 0, cnt = 0; for (let j = 0; j < n; j++) { if (i === j) continue; const a = result.align[i * n + j]; if (a > 0) { sum += a; cnt++; } } align[i] = cnt ? sum / cnt : null; }
    return { freqs: result.rungs.map((rg) => rg.freq), rank, align, R: result.rungs.length };
  }, [result, cfg.aggregation, cfg.tau, effConfMin, pooled]);
  const extraCols = (pooled ? 3 : altRanks ? 3 : result?.groups ? 1 : 0) + (showJR ? judgeRanks!.labels.length : 0) + (rungRanks ? rungRanks.R + 1 : 0);

  // Snapshot comparison: prior snapshot with the same key (or a chosen one).
  const mySnaps = useMemo(() => (result ? snapshots.filter((s) => s.key === resultKey).sort((a, b) => a.date.localeCompare(b.date)) : []), [snapshots, resultKey, result]);
  const compareSnap = useMemo(() => {
    if (!result) return null;
    if (compareId) return mySnaps.find((s) => s.id === compareId) ?? null;
    const prior = mySnaps.filter((s) => s.date < result.ranAt.slice(0, 10));
    return prior.length ? prior[prior.length - 1] : null;
  }, [mySnaps, compareId, result]);
  const priorRank = useMemo(() => {
    const m = new Map<string, number>();
    if (compareSnap?.ranks) for (const [t, r] of Object.entries(compareSnap.ranks)) m.set(t, r);
    else compareSnap?.order.forEach((t, i) => m.set(t, i + 1));
    return m;
  }, [compareSnap]);
  /** Prior POOLED rank (within snapshots only; absent on snapshots taken before the pooled view existed). */
  const priorPooled = useMemo(() => {
    const m = new Map<string, number>();
    if (compareSnap?.pooled) for (const [t, r] of Object.entries(compareSnap.pooled)) m.set(t, r);
    return m;
  }, [compareSnap]);

  // Weekly Ranks rankings (read-only, for the compare panel; lib/rankingsStore). A pick
  // saved before the rebuild is an old list id: it maps to that list's ranking.
  const rankingsBlob = useRankingsBlob();
  useEffect(() => { void hydrateRankings(); }, []);
  const wrLists = useMemo(() => rankingSummaries(rankingsBlob).map((r) => ({ id: r.key, name: r.label, order: r.order })), [rankingsBlob]);
  const compareWrKey = useMemo(
    () => (!compareWr || compareWr.startsWith("basket:") || compareWr.startsWith("book:") ? compareWr : resolveLegacyId(compareWr) ?? compareWr),
    // rankingsBlob: legacy ids resolve once the rankings load
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [compareWr, rankingsBlob],
  );

  // ── Run ──────────────────────────────────────────────────────────────────
  // Judges with their own series: one closes map per distinct (metric, mode), cached across runs.
  const extraClosesRef = useRef<Map<string, { series: JudgeSeries; closes: Map<string, TimeValue[]> }>>(new Map());
  // New prices under an open page: the next run loads them, the charts keep what the last run read.
  useEffect(() => onDataCleared(() => {
    for (const m of [closesRef.current, hourlyClosesRef.current]) delete (m as any).__basis;
    extraClosesRef.current = new Map();
  }), []);
  // Read inside loadCloses, which must stay stable for the callbacks that hold it.
  const globalRef = useRef(global); globalRef.current = global;
  const workbookLegsRef = useRef(workbookLegs); workbookLegsRef.current = workbookLegs;
  /** A bulk run's panels: legs stay typed here and reach the charts one at a time. */
  const bulkPanelsRef = useRef<{ panels: Panel[]; at: Map<string, [number, number]>; log: boolean } | null>(null);
  const judgeSeries = useMemo(() => distinctJudgeSeries(effLadder ? effLadder.rungs.flatMap((f) => rungSpecs(effLadder, f, activeSpecs)) : activeSpecs), [activeSpecs, effLadder]);
  /** Per-leg builder pipes by their panel key (lib/pairRankPipe.legPipeKey). */
  const legPipes = useMemo(() => {
    const m = new Map<string, IndicatorPipe>();
    for (const sp of effLadder ? effLadder.rungs.flatMap((f) => rungSpecs(effLadder, f, activeSpecs)) : activeSpecs) if (sp.pipe && sp.series && isLegPipeMetric(sp.series.metric)) m.set(sp.series.metric, sp.pipe);
    return m;
  }, [activeSpecs, effLadder]);
  const cfgRef = useRef(cfg); cfgRef.current = cfg;
  const loadCloses = useCallback(async (syms: string[], basis: string, onProgress: (done: number) => void, mode: BasisMode = "ratio", cache: Map<string, TimeValue[]> = closesRef.current, freq: Frequency = "daily") => {
    const map = new Map<string, TimeValue[]>();
    const cacheKey = `${basis}|${mode}|${freq}`;
    let idx = 0, done = 0;
    // A Global group's price-only legs come in bulk, not one request each.
    const sameCache = cacheKey === (cache as any).__basis;
    const bulk = globalRef.current && basis === "close" && freq === "daily"
      ? syms.filter((s) => !workbookLegsRef.current.has(s) && !(sameCache && cache.has(s))) : [];
    if (bulk.length) {
      const byId = new Map(bulk.map((s) => [s.toUpperCase(), s]));
      await loadBars(bulk, {
        fields: ["adjCloses"], isCancelled: () => cancelRef.current,
        onChunk: (rows) => {
          for (const [sym, row] of Object.entries(rows)) {
            const leg = byId.get(sym.toUpperCase());
            if (!leg || !row.adjCloses) continue;
            const pts: TimeValue[] = [];
            for (let i = 0; i < row.dates.length; i++) { const v = row.adjCloses[i]; if (Number.isFinite(v) && (mode === "spread" || v > 0)) pts.push({ time: row.dates[i], value: v }); }
            map.set(leg, pts);
          }
        },
      });
      done = bulk.length; onProgress(done);
      syms = syms.filter((s) => !byId.has(s.toUpperCase()));
    }
    const worker = async () => {
      for (;;) {
        const i = idx++;
        if (i >= syms.length) return;
        const leg = syms[i];
        const cached = cache.get(leg);
        if (cached && cacheKey === (cache as any).__basis) { map.set(leg, cached); }
        else {
          // Ratio basis needs positive values (log); spread keeps any finite value. Hourly = 60m price bars.
          try { map.set(leg, await loadPairSeries(leg, basis, mode, freq)); } catch { /* skip leg */ }
        }
        done++; onProgress(done);
      }
    };
    await Promise.all(Array.from({ length: 8 }, worker));
    (map as any).__basis = cacheKey;
    return map;
  }, []);
  /** Load every judge-specific series for `syms` (after the basis), reporting progress past `base`. */
  const loadJudgeSeries = useCallback(async (syms: string[], onProgress: (done: number) => void, base: number) => {
    const out = new Map<string, { series: JudgeSeries; closes: Map<string, TimeValue[]> }>();
    let offset = base;
    for (const sr of judgeSeries) {
      const key = judgeSeriesKey(sr);
      const prev = extraClosesRef.current.get(key)?.closes ?? new Map<string, TimeValue[]>();
      if (isLegPipeMetric(sr.metric)) {
        // Per-leg builder judge: each name's own indicator line (steps on its bars), scored as A − B.
        const pipe = legPipes.get(sr.metric);
        const basis = cfgRef.current.basis;
        const cached = (prev as any).__basis === basis && syms.every((s) => prev.has(s));
        const closes = cached ? prev : pipe ? await loadLegPipeCloses(syms, pipe, {
          basis, onProgress: (d) => onProgress(offset + d), isCancelled: () => cancelRef.current,
          loadSeries: (ss, metric) => loadCloses(ss, metric, () => { /* progress counted per leg below */ }, "spread", new Map()),
        }) : new Map<string, TimeValue[]>();
        (closes as any).__basis = basis;
        out.set(key, { series: sr, closes });
        offset += syms.length;
        continue;
      }
      const closes = await loadCloses(syms, sr.metric, (d) => onProgress(offset + d), sr.mode, prev);
      out.set(key, { series: sr, closes });
      offset += syms.length;
    }
    extraClosesRef.current = out;
    return out;
  }, [judgeSeries, loadCloses, legPipes]);

  const run = useCallback(async () => {
    if (!canRun) { setNote(cfg.mode === "ladder" && !effLadder ? "Pick at least two rungs for a ladder." : within ? `No ${pairingLevelLabel} group has enough names.` : "Need at least 3 legs in scope."); return; }
    if (priceOnlyLegs > 0 && priceGate) { setNote(priceGate); return; }
    setBusy(true); cancelRef.current = false; setNote(null);
    const t0 = performance.now();
    let bulk: BulkLoad | null = null;
    let pool: ReturnType<typeof createSweepPool> | null = null;
    try {
      // Rungs to score (top first). Single mode = one rung. The daily feed serves D / W / M
      // (W / M collapse inside the kernel); the H rung reads 60m bars.
      const rungs: Frequency[] = effLadder ? effLadder.rungs : [cfg.freq];
      const needsDaily = rungs.some((f) => f !== "hourly");
      const loadTotal = legs.length * ((needsDaily ? 1 : 0) + (needHourly ? 1 : 0) + judgeSeries.length);
      setProgress({ phase: "load", done: 0, total: loadTotal });
      if (needHourly && !hourlyBasisOk(cfg.basis)) throw new Error(HOURLY_BASIS_NOTE);
      let loaded = 0;
      // A big Global group loads on a worker and stays in typed arrays.
      const bulkLegs = global && needsDaily && cfg.basis === "close" && legs.length > LEAN_RUN_LEGS ? legs.filter((l) => !workbookLegs.has(l)) : [];
      const dailyLegs = bulkLegs.length ? legs.filter((l) => workbookLegs.has(l)) : legs;
      const closesD = needsDaily ? await loadCloses(dailyLegs, cfg.basis, (done) => setProgress({ phase: "load", done: loaded + done, total: loadTotal }), effBasisMode, closesRef.current, "daily") : null;
      if (needsDaily) loaded += dailyLegs.length;
      if (cancelRef.current) { setNote("Cancelled."); return; }
      if (bulkLegs.length) {
        bulk = await startBulkLoad({
          ids: bulkLegs, given: closesD!, log: effBasisMode !== "spread", isCancelled: () => cancelRef.current,
          onProgress: (done) => setProgress({ phase: "load", done: loaded + done, total: loadTotal }),
        });
        loaded += bulkLegs.length;
      }
      // Single hourly mode keeps the 60m closes in closesRef (the charts show session closes); a ladder keeps them aside.
      const closesH = needHourly ? await loadCloses(legs, cfg.basis, (done) => setProgress({ phase: "load", done: loaded + done, total: loadTotal }), effBasisMode, needsDaily ? hourlyClosesRef.current : closesRef.current, "hourly") : null;
      if (needHourly) loaded += legs.length;
      if (cancelRef.current) { setNote("Cancelled."); return; }
      const closes = closesD ?? closesH!;
      const extraCloses = await loadJudgeSeries(legs, (done) => setProgress({ phase: "load", done: loaded + done, total: loadTotal }), 0);
      if (cancelRef.current) { setNote("Cancelled."); return; }
      const dailyBars = (l: string) => (bulk ? bulk.counts.get(l) ?? 0 : closesD?.get(l)?.length ?? 0);
      const hasBars = (l: string) => (!closesD || dailyBars(l) >= cfg.minBars) && (!closesH || (closesH.get(l)?.length ?? 0) >= cfg.minBars);
      const withHistory = legs.filter(hasBars);
      const historyOk = new Set(withHistory);
      const dropped = legs.filter((l) => !historyOk.has(l));
      // Groups: one tournament per group. All-pairs mode is the single group
      // covering every leg — same code path, identical result to the old one.
      // Within mode re-partitions AFTER the history filter (a dropped name must
      // not keep its group alive) and keeps only grouped names.
      let usable: string[]; let groups: PairGroup[]; let skipped: RunResult["skipped"];
      if (within) {
        const minGroup = (pairing as { minGroup: number }).minGroup;
        const pre = partitionLegs(withHistory, groupOf, minGroup);
        usable = pre.groups.flatMap((g) => g.idx.map((i) => withHistory[i])).sort();
        groups = partitionLegs(usable, groupOf, minGroup).groups;
        skipped = pre.skipped;
        if (!groups.length) throw new Error(`No ${pairingLevelLabel} group has ≥${minGroup} names with ≥${cfg.minBars} bars of "${cfg.basis}". Pick another level or basis, or lower Min bars.`);
      } else {
        usable = withHistory;
        if (usable.length < 3) throw new Error(`Only ${usable.length} leg(s) have ≥${cfg.minBars} bars of "${cfg.basis}". Pick another basis or lower Min bars.`);
        groups = [{ label: "", idx: usable.map((_, i) => i) }];
        skipped = undefined;
      }
      const n = usable.length; const P = groupPairCount(groups);
      // Plan L4: a rung may score with its own preset (e.g. W trend + H pullback); the top rung's judges are the result's.
      const specsFor = (f: Frequency) => rungSpecs(effLadder, f, activeSpecs);
      const specs = specsFor(rungs[0]);
      const extra = needsExtras(rungs.flatMap(specsFor)) ? judgeExtras(rungs.flatMap(specsFor)) : undefined;
      const scorers = takePool();
      pool = scorers;
      // One sub-panel per group PER FEED; jobs are per-group × per-rung pair ranges sized so the pool stays busy.
      const panelsD = bulk
        ? await bulk.panels(groups.map((g) => g.idx.map((i) => usable[i])))
        : closesD ? groups.map((g) => buildPanel(g.idx.map((i) => usable[i]), closesD, effBasisMode !== "spread")) : null;
      if (bulk && panelsD) {
        const at = new Map<string, [number, number]>();
        panelsD.forEach((pn, gi) => pn.legs.forEach((l, row) => at.set(l, [gi, row])));
        bulkPanelsRef.current = { panels: panelsD, at, log: effBasisMode !== "spread" };
      } else bulkPanelsRef.current = null;
      const panelsH = closesH ? groups.map((g) => buildPanel(g.idx.map((i) => usable[i]), closesH, effBasisMode !== "spread")) : null;
      const panelFor = (f: Frequency, gi: number) => (f === "hourly" ? panelsH! : panelsD!)[gi];
      // Judges with their own series: extra panels per group, aligned to that feed's dates (carried forward on the hourly axis).
      const extraD = panelsD && extraCloses.size ? groups.map((g, gi) => extraPanelsFor(g.idx.map((i) => usable[i]), panelsD[gi].dates, extraCloses)) : null;
      const extraH = panelsH && extraCloses.size ? groups.map((g, gi) => extraPanelsFor(g.idx.map((i) => usable[i]), panelsH[gi].dates, extraCloses)) : null;
      const extraFor = (f: Frequency, gi: number) => (f === "hourly" ? extraH : extraD)?.[gi];
      const R = rungs.length;
      const rangeOf = (block: number, size: number) => Array.from({ length: Math.min(TILE_LEGS, size - block * TILE_LEGS) }, (_, k) => block * TILE_LEGS + k);
      // A big run keeps scores only. rankMean still needs the per-judge parts.
      const lean = n > LEAN_RUN_LEGS;
      const leanFlags = lean ? { lite: true, keepParts: combineCfg.rule === "rankMean" } : {};
      const chunkCount = Math.max(1, Math.min(P, Math.ceil((scorers.size * 3) / R)));
      const per = Math.max(1, Math.ceil(P / chunkCount));
      const jobs: Array<{ r: number; g: number; start: number; end: number; a?: number; b?: number }> = [];
      rungs.forEach((_, r) => groups.forEach((g, gi) => {
        if (lean) {
          // Tiles of two blocks: a job carries those legs, not the whole panel.
          const blocks = Math.ceil(g.idx.length / TILE_LEGS);
          for (let a = 0; a < blocks; a++) for (let b = a; b < blocks; b++) {
            const nA = Math.min(TILE_LEGS, g.idx.length - a * TILE_LEGS), nB = Math.min(TILE_LEGS, g.idx.length - b * TILE_LEGS);
            const pairs = a === b ? pairCount(nA) : nA * nB;
            if (pairs > 0) jobs.push({ r, g: gi, start: 0, end: pairs, a, b });
          }
          return;
        }
        const Pg = pairCount(g.idx.length); for (let s = 0; s < Pg; s += per) jobs.push({ r, g: gi, start: s, end: Math.min(Pg, s + per) });
      }));
      const chunksBy: ChunkResult[][][] = rungs.map(() => groups.map(() => []));
      // A large run writes each tile straight into its N×N as it lands.
      const leanOut = lean ? rungs.map((f) => ({
        m: { n, s: new Float32Array(n * n), conf: new Float32Array(n * n) } as VerdictMatrix,
        bars: new Uint16Array(pairCount(n)),
        parts: (leanFlags as { keepParts?: boolean }).keepParts ? new Float32Array(pairCount(n) * specsFor(f).length) : new Float32Array(0),
        whys: [] as string[],
      })) : null;
      const today = todayStr();
      let next = 0, done = 0;
      setProgress({ phase: "score", done: 0, total: P * R });
      const lane = async () => {
        while (!cancelRef.current) {
          const job = jobs[next++];
          if (!job) return;
          const f = rungs[job.r]; const panel = panelFor(f, job.g);
          const tiled = job.a !== undefined && job.b !== undefined;
          const rowsA = tiled ? rangeOf(job.a!, groups[job.g].idx.length) : [];
          const rowsB = tiled && job.a !== job.b ? rangeOf(job.b!, groups[job.g].idx.length) : [];
          const rows = [...rowsA, ...rowsB];
          const pick = (arrs: Float64Array[]) => (tiled ? rows.map((i) => arrs[i]) : arrs);
          const extras = extraFor(f, job.g);
          const payload: ChunkPayload = {
            ...leanFlags, dates: panel.dates, series: pick(panel.series),
            panels: extras && tiled ? Object.fromEntries(Object.entries(extras).map(([k, v]) => [k, pick(v)])) : extras,
            specs: specsFor(f), start: job.start, end: job.end, n: tiled ? rows.length : groups[job.g].idx.length,
            crossAt: rowsB.length ? rowsA.length : undefined,
            minBars: cfg.minBars, freq: f, partial: cfg.partial, today, combine: combineCfg,
          };
          // A large run never falls back to the page: that would freeze the tab, so it stops and says so.
          const r = await scorers.run<ChunkResult>({ type: "run", payload }, async () => {
            if (lean) throw new RangeError("scoring worker stopped");
            return scorePairChunk(payload, extra);
          });
          if (r && leanOut) {
            const o = leanOut[job.r];
            stitchTile(n, o.m, o.bars, r, rows.map((i) => groups[job.g].idx[i]), rowsB.length ? rowsA.length : 0, o.parts.length ? o.parts : null, specsFor(f).length);
          } else if (r) chunksBy[job.r][job.g].push(r);
          done += job.end - job.start;
          setProgress({ phase: "score", done, total: P * R });
        }
      };
      await Promise.all(Array.from({ length: scorers.size }, lane));
      // Every lane is done, so nothing is in flight: the pool is kept for the next run (a cancelled run ends it).
      pool = null;
      if (cancelRef.current) { scorers.terminate(); setNote("Cancelled."); return; }
      keepPool(scorers);
      // Stitch each rung into its own N×N; rank-average rule is a per-rung post-pass.
      const sts: Array<{ m: VerdictMatrix; parts: Float32Array; whys: string[]; bars: Int32Array | Uint16Array }> = leanOut
        ?? rungs.map((f, r) => stitchGroupChunks(n, specsFor(f).length, groups.map((g, gi) => ({ idx: g.idx, chunks: chunksBy[r][gi] }))));
      if (combineCfg.rule === "rankMean") sts.forEach((st, r) => setMatrixFromPairs(st.m, rankMeanFromParts(st.parts, P, specsFor(rungs[r]), extra)));
      const st = sts[0];
      // Ladder: combine top-down; parts / whys / bars reported are the TOP rung's (judge ranks read the top rung).
      const lad = effLadder ? combineRungs(sts.map((x) => x.m), effLadder.rule, cfg.tau, effConfMin) : null;
      const m = lad ? lad.m : st.m;
      const whys = lad
        ? st.whys.map((w, p) => { const [i, j] = pairAt(n, p); const k = i * n + j; return `${rungs.map((f, r) => `${FREQ_LABEL[f]} ${fmtS(sts[r].m.s[k])}`).join(" · ")} → aligned ${lad.align[k]}/${R}${lad.topDecided[k] ? "" : " (top neutral)"} — ${FREQ_LABEL[rungs[0]]}: ${w}`; })
        : st.whys;
      const allPanels = [...(panelsD ?? []), ...(panelsH ?? [])];
      const lastDate = allPanels.reduce((d, p) => { const x = p.dates[p.dates.length - 1] ?? ""; return x > d ? x : d; }, "");
      const res: RunResult = {
        legs: usable, n, s: lean ? m.s : Array.from(m.s), conf: lean ? m.conf : Array.from(m.conf),
        parts: lean ? (st.parts.length ? st.parts : undefined) : Array.from(st.parts), whys: lean ? undefined : whys,
        bars: lean ? st.bars as Uint16Array : Array.from(st.bars),
        specs, presetId: cfg.presetId, presetLabel, freq: effFreq, basis: cfg.basis, basisMode: effBasisMode, combine: combineCfg, minBars: cfg.minBars,
        ladder: effLadder ?? undefined, partial: cfg.partial || undefined,
        rungs: lad ? rungs.map((f, r) => ({ freq: f, s: lean ? sts[r].m.s : Array.from(sts[r].m.s), conf: lean ? sts[r].m.conf : Array.from(sts[r].m.conf), whys: lean ? undefined : sts[r].whys })) : undefined,
        align: lad ? (lean ? lad.align : Array.from(lad.align)) : undefined,
        judgeHash: judgeHash(specs, effFreq, basisKey(cfg.basis, effBasisMode), cfg.minBars, combineCfg, effLadder, cfg.partial), scopeHash: scopeHash(legs, pairingKey(pairing)),
        pairing: within ? pairing : undefined, groups: within ? groups : undefined, skipped,
        ranAt: new Date().toISOString(), lastDate, dateCount: Math.max(0, ...(panelsD ?? panelsH ?? []).map((p) => p.dates.length)),
        ms: Math.round(performance.now() - t0), dropped,
      };
      closesRef.current = closes; if (closesH && needsDaily) hourlyClosesRef.current = closesH; setClosesVersion((v) => v + 1);
      // Daily snapshot (replace same-day entry for this scope+judge). Within
      // mode also stores each name's rank inside its group — the Δ column
      // compares those, never positions in the concatenated display order.
      const key = `${res.scopeHash}:${res.judgeHash}`;
      const saveSnapshot = (order: number[], scores: number[], ga: { groupRank: number[]; pooledRank: number[] } | null) => {
        const snap: Snapshot = {
          id: `ps-${Date.now().toString(36)}`, date: todayStr(), key, presetLabel, order: order.map((i) => usable[i]), scores: order.map((i) => scores[i]),
          ranks: ga ? Object.fromEntries(usable.map((t, i) => [t, ga.groupRank[i]])) : undefined,
          pooled: ga ? Object.fromEntries(usable.map((t, i) => [t, ga.pooledRank[i]])) : undefined,
          book: (() => { try { return bookSnapshot(m, usable, cfg.tau, effConfMin); } catch { return undefined; } })(),
        };
        setSnapshots((prev) => {
          const others = prev.filter((s) => !(s.key === key && s.date === snap.date));
          const mine = [...others.filter((s) => s.key === key), snap].sort((a, b) => a.date.localeCompare(b.date)).slice(-90)
            .map((s, i, arr) => (i < arr.length - 30 && s.book ? { ...s, book: undefined } : s));
          return [...others.filter((s) => s.key !== key), ...mine];
        });
      };
      // A large run's order comes back from the results worker.
      if (lean) pendingSnapshot.current = (core) => saveSnapshot(core.order, core.scores, within ? core : null);
      setResults([res]);
      if (!lean) {
        persistResults([res]);
        const ga = within ? aggregateGrouped(m, groups, usable, cfg.aggregation, cfg.tau, effConfMin) : null;
        const scores0 = ga ? ga.scores : aggregate(m, cfg.aggregation, cfg.tau, effConfMin);
        saveSnapshot(ga ? ga.order : orderByScore(scores0, usable), scores0, ga);
      }
      setCompareId("");
      const notes: string[] = [];
      if (dropped.length) notes.push(`${dropped.length} leg(s) dropped for insufficient "${cfg.basis}" history: ${dropped.slice(0, 8).join(", ")}${dropped.length > 8 ? "…" : ""}`);
      if (skipped?.small.length) notes.push(`${skipped.small.length} name(s) in ${pairingLevelLabel} groups under the minimum: ${skipped.small.slice(0, 8).join(", ")}${skipped.small.length > 8 ? "…" : ""}`);
      if (skipped?.unclassified.length) notes.push(`${skipped.unclassified.length} name(s) without a ${pairingLevelLabel}: ${skipped.unclassified.slice(0, 8).join(", ")}${skipped.unclassified.length > 8 ? "…" : ""}`);
      if (bulk?.missing.length) notes.push(`${bulk.missing.length} name(s) had no prices: ${bulk.missing.slice(0, 8).join(", ")}${bulk.missing.length > 8 ? "…" : ""}`);
      if (notes.length) setNote(notes.join(" · "));
    } catch (e: any) {
      cancelRef.current = true; // stops any lane still going
      const tooBig = e instanceof RangeError || /allocation failed|out of memory/i.test(String(e?.message));
      setNote(e instanceof RunCancelled ? "Cancelled."
        : tooBig ? `This run stopped before finishing, most likely out of memory: ${legs.length.toLocaleString()} names, ${pairCount(legs.length).toLocaleString()} pairs. Nothing was trimmed. Narrow the group or set a Top N.`
        : e?.message ?? String(e));
    } finally {
      bulk?.close();
      pool?.terminate();
      setBusy(false); setProgress(null);
    }
  }, [legs, cfg, activeSpecs, presetLabel, loadCloses, loadJudgeSeries, judgeSeries.length, setResults, persistResults, canRun, within, pairing, groupOf, pairingLevelLabel, effConfMin, effBasisMode, combineCfg, effLadder, effFreq, needHourly, priceOnlyLegs, priceGate, global, workbookLegs, takePool, keepPool]);

  const cancel = () => { cancelRef.current = true; };
  // Neutral middle = the theme background (matrixCellRgb; dark = the original scale).
  const matrixColorAt = useCallback((i: number, j: number): [number, number, number] => {
    if (!matrix || !derived || i === j) return matrixEmptyRgb(theme);
    const a = derived.order[i], b = derived.order[j];
    const v = matrix.s[a * matrix.n + b];
    if (v !== v) return matrixEmptyRgb(theme);
    return matrixCellRgb(v, theme);
  }, [matrix, derived, theme]);

  // ── Walk-forward validation ──────────────────────────────────────────────
  const [valBusy, setValBusy] = useState(false);
  const [valProgress, setValProgress] = useState<{ label: string; done: number; total: number } | null>(null);
  const [valNote, setValNote] = useState<string | null>(null);
  const [valYears, setValYears] = usePersistedState<number>("reit-viz:pair-rank:val-years", 5);
  const [valAll, setValAll] = usePersistedState<boolean>("reit-viz:pair-rank:val-all", false);
  const [valEntries, setValEntries] = useState<ValidationEntry[]>([]);
  // Horizon labels of the shown validation (all entries of one validation share a frequency).
  const valH1 = horizonLabel(valEntries[0]?.wf.summaries[0]?.horizon ?? freqCal(cfg.freq).horizons[0], valEntries[0]?.freq ?? cfg.freq);
  const valH2 = horizonLabel(valEntries[0]?.wf.summaries[1]?.horizon ?? freqCal(cfg.freq).horizons[1], valEntries[0]?.freq ?? cfg.freq);
  const [valOpen, setValOpen] = useState<number>(0);
  const valCancelRef = useRef(false);

  /** Ladder walk-forward (plan L3): month-ends on the daily axis; each rung scored
   *  as-of (closed W / M bars only; the H rung on the 60m panel cut at the session
   *  boundary), combined date by date under every rule, plus each rung alone — one
   *  table answers "does top-down beat the best single frequency?". The chosen
   *  rule's row also carries the alignment buckets. */
  const runLadderValidation = useCallback(async (useLegs: string[], lad: LadderCfg) => {
    const rungs = lad.rungs;
    const wantHourly = rungs.includes("hourly");
    const needsDaily = rungs.some((f) => f !== "hourly");
    if (wantHourly && !hourlyBasisOk(cfg.basis)) throw new Error(HOURLY_BASIS_NOTE);
    const cal = freqCal("daily");
    const loadTotal = useLegs.length * ((needsDaily ? 1 : 0) + (wantHourly ? 1 : 0) + judgeSeries.length);
    let loaded = 0;
    // Returns and the validation calendar live on the daily axis; the H rung needs the daily feed too.
    const closesD = await loadCloses(useLegs, cfg.basis, (done) => setValProgress({ label: "loading legs", done: loaded + done, total: loadTotal }), effBasisMode, closesRef.current, "daily");
    loaded += useLegs.length;
    closesRef.current = closesD; setClosesVersion((v) => v + 1);
    const closesH = wantHourly ? await loadCloses(useLegs, cfg.basis, (done) => setValProgress({ label: "loading 60m bars", done: loaded + done, total: loadTotal }), effBasisMode, hourlyClosesRef.current, "hourly") : null;
    if (closesH) { hourlyClosesRef.current = closesH; loaded += useLegs.length; }
    const extraCloses = await loadJudgeSeries(useLegs, (done) => setValProgress({ label: "loading judge series", done: loaded + done, total: loadTotal }), 0);
    const withHistory = useLegs.filter((l) => (closesD.get(l)?.length ?? 0) >= cfg.minBars && (!closesH || (closesH.get(l)?.length ?? 0) >= cfg.minBars));
    let usable: string[]; let valGroups: PairGroup[];
    if (within) {
      const minGroup = (pairing as { minGroup: number }).minGroup;
      const pre = partitionLegs(withHistory, groupOf, minGroup);
      usable = pre.groups.flatMap((g) => g.idx.map((i) => withHistory[i])).sort();
      valGroups = partitionLegs(usable, groupOf, minGroup).groups;
      if (!valGroups.length || usable.length < 5) throw new Error(`Only ${usable.length} name(s) in ${pairingLevelLabel} groups with ≥${cfg.minBars} bars of "${cfg.basis}".`);
    } else {
      usable = withHistory;
      if (usable.length < 5) throw new Error(`Only ${usable.length} leg(s) have ≥${cfg.minBars} bars of "${cfg.basis}".`);
      valGroups = [{ label: "", idx: usable.map((_, i) => i) }];
    }
    const panel = buildPanel(usable, closesD, effBasisMode !== "spread");
    const panelH = closesH ? buildPanel(usable, closesH, effBasisMode !== "spread") : null;
    const extraD = extraCloses.size ? extraPanelsFor(usable, panel.dates, extraCloses) : null;
    const extraH = panelH && extraCloses.size ? extraPanelsFor(usable, panelH.dates, extraCloses) : null;
    let returnSeries = panel.series;
    if (cfg.basis !== "close") {
      setValProgress({ label: "loading prices", done: 0, total: usable.length });
      const priceMap = new Map<string, TimeValue[]>();
      let pi = 0;
      await Promise.all(Array.from({ length: 8 }, async () => { for (;;) { const k = pi++; if (k >= usable.length) return; try { priceMap.set(usable[k], await loadPairSeries(usable[k], "close", "ratio", "daily")); } catch { /* skip */ } setValProgress({ label: "loading prices", done: k + 1, total: usable.length }); } }));
      returnSeries = alignPanelTo(panel.dates, buildPanel(usable, priceMap));
    }
    const T = panel.dates.length;
    const warm = cfg.minBars + 60;
    const all = rebalanceIndices(panel.dates, "daily").filter((i) => i + 1 >= warm && i + cal.horizons[0] < T).map((i) => i + 1);
    const endIdxs = all.slice(-Math.max(6, Math.round(valYears * cal.periodsPerYear)));
    if (endIdxs.length < 6) throw new Error(`Only ${endIdxs.length} usable ${cal.rebalanceLabel} — not enough history for "${cfg.basis}" (need ≥${warm} bars before the first rebalance).`);
    // The H rung scores as-of the same dates on its own axis: every bar of the as-of session in, the next session out.
    const endIdxsH = panelH ? endIdxs.map((e) => hourlyEndIdxFor(panelH.dates, panel.dates[e - 1])) : null;
    const specsFor = (f: Frequency) => rungSpecs(lad, f, activeSpecs);
    const extra = needsExtras(rungs.flatMap(specsFor)) ? judgeExtras(rungs.flatMap(specsFor)) : undefined;
    const pool = createSweepPool(() => new Worker(new URL("../workers/pairRank.worker.ts", import.meta.url), { type: "module" }));
    const entries: ValidationEntry[] = [];
    const t0 = performance.now();
    try {
      // One as-of result per rung (same job / lane scaffolding as the single path).
      const rungVals: ValidateResult[] = [];
      for (const f of rungs) {
        if (valCancelRef.current) break;
        const useH = f === "hourly";
        const pnl = useH ? panelH! : panel; const ex = useH ? extraH : extraD; const ends = useH ? endIdxsH! : endIdxs;
        const dateSlices: number[][] = Array.from({ length: Math.min(pool.size, ends.length) }, () => []);
        ends.forEach((e, k) => dateSlices[k % dateSlices.length].push(e));
        const jobs = valGroups.flatMap((g, gi) => dateSlices.map((slice) => ({ gi, g, slice })));
        const doneBy = new Array<number>(jobs.length).fill(0);
        const total = ends.length * valGroups.length;
        const report = () => setValProgress({ label: `${FREQ_LABEL[f]} rung`, done: doneBy.reduce((a, b) => a + b, 0), total });
        report();
        const outs: Array<{ gi: number; r: ValidateResult | null }> = [];
        let nextJob = 0;
        const lane = async () => {
          while (!valCancelRef.current) {
            const k = nextJob++; const job = jobs[k];
            if (!job) return;
            const panelsFor = ex ? Object.fromEntries(Object.entries(ex).map(([key, arrs]) => [key, job.g.idx.map((i) => arrs[i])])) : undefined;
            const payload: ValidatePayload = { dates: pnl.dates, series: job.g.idx.map((i) => pnl.series[i]), panels: panelsFor, specs: specsFor(f), n: job.g.idx.length, minBars: cfg.minBars, freq: f, partial: false, endIdxs: job.slice, keepParts: combineCfg.rule === "rankMean", combine: combineCfg };
            const r = await pool.run<ValidateResult>({ type: "validate", payload }, async () => scorePairsAtDates(payload, extra, (d) => { doneBy[k] = d; report(); }), (msg) => { if (typeof msg?.done === "number") { doneBy[k] = msg.done; report(); } });
            outs.push({ gi: job.gi, r: r ?? null });
          }
        };
        await Promise.all(Array.from({ length: pool.size }, lane));
        if (valCancelRef.current) break;
        const mergeDates = (rs: Array<ValidateResult | null>): ValidateResult => {
          const flat: Array<{ e: number; s: Float32Array; c: Float32Array; p?: Float32Array }> = [];
          rs.forEach((r) => { if (r) r.endIdxs.forEach((e, k) => flat.push({ e, s: r.s[k], c: r.conf[k], p: r.parts?.[k] })); });
          flat.sort((a, b) => a.e - b.e);
          const allParts = flat.length > 0 && flat.every((x) => !!x.p);
          return { endIdxs: flat.map((x) => x.e), s: flat.map((x) => x.s), conf: flat.map((x) => x.c), ...(allParts ? { parts: flat.map((x) => x.p!) } : {}) };
        };
        const perGroup = valGroups.map((g, gi) => ({ idx: g.idx, val: mergeDates(outs.filter((x) => x.gi === gi).map((x) => x.r)) }));
        const merged = within ? stitchValidateResults(usable.length, perGroup) : perGroup[0].val;
        if (combineCfg.rule === "rankMean" && merged.parts) merged.s = merged.parts.map((pt) => rankMeanFromParts(pt, pairCount(usable.length), specsFor(f), extra));
        // Re-key the H rung onto the daily rebalance indices so every rung lines up on the return axis.
        if (useH) merged.endIdxs = endIdxs.slice();
        rungVals.push(merged);
      }
      if (valCancelRef.current || rungVals.length !== rungs.length) { setValNote("Validation cancelled."); return; }
      const mkEntry = (label: string, val: ValidateResult, ladderMeta: ValidationEntry["ladder"], buckets?: AlignBucketResult): ValidationEntry => ({
        label, presetId: cfg.presetId, basis: cfg.basis, freq: "daily", aggregation: cfg.aggregation, tau: cfg.tau, confMin: effConfMin,
        wf: walkForwardEval(panel, val, cal.horizons, cfg.aggregation, cfg.tau, effConfMin, returnSeries, within ? valGroups : undefined, cal),
        pw: pairWalkForwardEval(panel, val, cal.horizons, cfg.tau, effConfMin, returnSeries, VAL_TOP_KS, VAL_NAME_CAP, cal),
        n: usable.length, ms: Math.round(performance.now() - t0), groups: within ? valGroups.length : undefined, level: within ? pairingLevelLabel : undefined,
        ladder: ladderMeta, buckets,
      });
      // The chosen rule first (with alignment buckets), the other rules, then each rung alone.
      const pl = ladderPresetLabel(lad);
      const lab = ladderLabel(lad) + (pl ? ` (${pl})` : "");
      const chosen = combineValidateRungs(rungVals, lad.rule, cfg.tau, effConfMin);
      entries.push(mkEntry(`${lab} ${lad.rule}`, chosen.val, { label: lab, rule: lad.rule, rungs }, alignmentBuckets(panel, chosen, cal.horizons, returnSeries, rungs.length)));
      for (const r of LADDER_RULES) if (r.value !== lad.rule) entries.push(mkEntry(`${lab} ${r.value}`, combineValidateRungs(rungVals, r.value, cfg.tau, effConfMin).val, { label: lab, rule: r.value, rungs }));
      rungs.forEach((f, k) => { const id = lad.presets?.[f]; entries.push(mkEntry(`${FREQ_LABEL[f]} alone${id && id !== "run" ? ` (${PRESET_SHORT[id] ?? id})` : ""}`, rungVals[k], { label: FREQ_LABEL[f], rule: null, rungs: [f] })); });
      setValEntries(entries.slice());
    } finally { pool.terminate(); }
    setValOpen(0);
  }, [cfg, activeSpecs, loadCloses, loadJudgeSeries, judgeSeries.length, within, effConfMin, pairing, groupOf, pairingLevelLabel, effBasisMode, combineCfg, valYears]);

  const runValidation = useCallback(async () => {
    const useLegs = result?.legs ?? legs;
    if (useLegs.length < 5) { setValNote("Need at least 5 legs to validate."); return; }
    setValBusy(true); valCancelRef.current = false; setValNote(null);
    try {
      setValProgress({ label: "loading legs", done: 0, total: useLegs.length });
      if (effLadder) { await runLadderValidation(useLegs, effLadder); return; }
      if (cfg.freq === "hourly" && !hourlyBasisOk(cfg.basis)) throw new Error(HOURLY_BASIS_NOTE);
      const cal = freqCal(cfg.freq);
      const closes = await loadCloses(useLegs, cfg.basis, (done) => setValProgress({ label: "loading legs", done, total: useLegs.length }), effBasisMode, closesRef.current, cfg.freq);
      closesRef.current = closes; setClosesVersion((v) => v + 1);
      const extraCloses = await loadJudgeSeries(useLegs, (done) => setValProgress({ label: "loading judge series", done, total: useLegs.length * (1 + judgeSeries.length) }), useLegs.length);
      const withHistory = useLegs.filter((l) => (closes.get(l)?.length ?? 0) >= cfg.minBars);
      // Same group discipline as the run: within mode re-partitions after the
      // history filter and validates each group as its own tournament.
      let usable: string[]; let valGroups: PairGroup[];
      if (within) {
        const minGroup = (pairing as { minGroup: number }).minGroup;
        const pre = partitionLegs(withHistory, groupOf, minGroup);
        usable = pre.groups.flatMap((g) => g.idx.map((i) => withHistory[i])).sort();
        valGroups = partitionLegs(usable, groupOf, minGroup).groups;
        if (!valGroups.length || usable.length < 5) throw new Error(`Only ${usable.length} name(s) in ${pairingLevelLabel} groups with ≥${cfg.minBars} bars of "${cfg.basis}".`);
      } else {
        usable = withHistory;
        if (usable.length < 5) throw new Error(`Only ${usable.length} leg(s) have ≥${cfg.minBars} bars of "${cfg.basis}".`);
        valGroups = [{ label: "", idx: usable.map((_, i) => i) }];
      }
      const panel = buildPanel(usable, closes, effBasisMode !== "spread");
      const extraFull = extraCloses.size ? extraPanelsFor(usable, panel.dates, extraCloses) : null;
      // Forward returns are always PRICE returns: on a multiple basis load the
      // price series too and re-index them onto the multiple's date axis.
      let returnSeries = panel.series;
      if (cfg.basis !== "close") {
        setValProgress({ label: "loading prices", done: 0, total: usable.length });
        const priceMap = new Map<string, TimeValue[]>();
        let pi = 0;
        await Promise.all(Array.from({ length: 8 }, async () => { for (;;) { const k = pi++; if (k >= usable.length) return; try { priceMap.set(usable[k], await loadPairSeries(usable[k], "close", "ratio", cfg.freq)); } catch { /* skip */ } setValProgress({ label: "loading prices", done: k + 1, total: usable.length }); } }));
        returnSeries = alignPanelTo(panel.dates, buildPanel(usable, priceMap));
      }
      const T = panel.dates.length;
      // minBars + 60 are trading days; W/M panels are on the daily axis, the H panel is hourly.
      const warm = Math.round((cfg.minBars + 60) * (cfg.freq === "hourly" ? BARS_PER_SESSION.hourly : 1));
      const all = rebalanceIndices(panel.dates, cfg.freq).filter((i) => i + 1 >= warm && i + cal.horizons[0] < T).map((i) => i + 1);
      const endIdxs = all.slice(-Math.max(6, Math.round(valYears * cal.periodsPerYear)));
      if (endIdxs.length < 6) throw new Error(`Only ${endIdxs.length} usable ${cal.rebalanceLabel} — not enough history for "${cfg.basis}" (need ≥${warm} bars before the first rebalance).`);
      const wantBasis = cfg.basis === "close" ? "close" : "multiple";
      const sets = valAll
        ? JUDGE_PRESETS.filter((p) => p.basis === wantBasis).map((p) => ({ label: p.label, presetId: p.id, specs: p.specs, tau: p.tau, confMin: within ? Math.max(p.confMin, WITHIN_CONF_MIN) : p.confMin }))
        : [{ label: presetLabel, presetId: cfg.presetId, specs: activeSpecs, tau: cfg.tau, confMin: effConfMin }];
      const pool = createSweepPool(() => new Worker(new URL("../workers/pairRank.worker.ts", import.meta.url), { type: "module" }));
      const entries: ValidationEntry[] = [];
      try {
        for (const set of sets) {
          if (valCancelRef.current) break;
          const t0 = performance.now();
          const extra = needsExtras(set.specs) ? judgeExtras(set.specs) : undefined;
          // Jobs = group × round-robin slice of the rebalance dates, pulled by
          // pool.size lanes. All-pairs mode is the single group over every leg
          // (one panel copy per worker, as before). Within mode scores each
          // group's sub-panel ON THE FULL DATE AXIS so the endIdxs line up, then
          // stitches the per-date results back into global pair order.
          const dateSlices: number[][] = Array.from({ length: Math.min(pool.size, endIdxs.length) }, () => []);
          endIdxs.forEach((e, k) => dateSlices[k % dateSlices.length].push(e));
          const jobs = valGroups.flatMap((g, gi) => dateSlices.map((slice) => ({ gi, g, slice })));
          const doneBy = new Array<number>(jobs.length).fill(0);
          const total = endIdxs.length * valGroups.length;
          const report = () => setValProgress({ label: set.label, done: doneBy.reduce((a, b) => a + b, 0), total });
          report();
          const outs: Array<{ gi: number; r: ValidateResult | null }> = [];
          let nextJob = 0;
          const lane = async () => {
            while (!valCancelRef.current) {
              const k = nextJob++; const job = jobs[k];
              if (!job) return;
              const panelsFor = extraFull ? Object.fromEntries(Object.entries(extraFull).map(([k, arrs]) => [k, job.g.idx.map((i) => arrs[i])])) : undefined;
              const payload: ValidatePayload = { dates: panel.dates, series: job.g.idx.map((i) => panel.series[i]), panels: panelsFor, specs: set.specs, n: job.g.idx.length, minBars: cfg.minBars, freq: cfg.freq, endIdxs: job.slice, keepParts: set.specs.length > 1 || combineCfg.rule === "rankMean", combine: combineCfg };
              const r = await pool.run<ValidateResult>({ type: "validate", payload }, async () => scorePairsAtDates(payload, extra, (d) => { doneBy[k] = d; report(); }), (msg) => { if (typeof msg?.done === "number") { doneBy[k] = msg.done; report(); } });
              outs.push({ gi: job.gi, r: r ?? null });
            }
          };
          await Promise.all(Array.from({ length: pool.size }, lane));
          if (valCancelRef.current) break;
          const mergeDates = (rs: Array<ValidateResult | null>): ValidateResult => {
            const flat: Array<{ e: number; s: Float32Array; c: Float32Array; p?: Float32Array }> = [];
            rs.forEach((r) => { if (r) r.endIdxs.forEach((e, k) => flat.push({ e, s: r.s[k], c: r.conf[k], p: r.parts?.[k] })); });
            flat.sort((a, b) => a.e - b.e);
            const allParts = flat.length > 0 && flat.every((f) => !!f.p);
            return { endIdxs: flat.map((f) => f.e), s: flat.map((f) => f.s), conf: flat.map((f) => f.c), ...(allParts ? { parts: flat.map((f) => f.p!) } : {}) };
          };
          const perGroup = valGroups.map((g, gi) => ({ idx: g.idx, val: mergeDates(outs.filter((x) => x.gi === gi).map((x) => x.r)) }));
          const merged = within ? stitchValidateResults(usable.length, perGroup) : perGroup[0].val;
          // Rank-average rule: post-pass per rebalance date over that date's votes.
          if (combineCfg.rule === "rankMean" && merged.parts) merged.s = merged.parts.map((pt) => rankMeanFromParts(pt, pairCount(usable.length), set.specs, extra));
          const wf = walkForwardEval(panel, merged, cal.horizons, cfg.aggregation, set.tau, set.confMin, returnSeries, within ? valGroups : undefined, cal);
          const pw = pairWalkForwardEval(panel, merged, cal.horizons, set.tau, set.confMin, returnSeries, VAL_TOP_KS, VAL_NAME_CAP, cal);
          // Per-member walk-forward: each judge's own votes (from the kept parts), same aggregation — which member carries the signal.
          const cat = judgeExtras(set.specs);
          const voterSpecs = set.specs.map((sp, k) => ({ sp, k })).filter(({ sp }) => !isGateSpec(sp, cat));
          const byJudge = merged.parts && voterSpecs.length > 1
            ? voterSpecs.map(({ sp, k }) => ({
              label: getJudge(sp.id, cat)?.label ?? sp.id, series: sp.pipe ? sourceLabel(sp.pipe, basisLabelOf(cfg.basis)) : sp.series ? judgeSeriesKey(sp.series) : null, weight: sp.weight, sign: sp.sign,
              wf: walkForwardEval(panel, memberValidate(merged, set.specs.length, k), cal.horizons, cfg.aggregation, set.tau, set.confMin, returnSeries, within ? valGroups : undefined, cal),
            }))
            : undefined;
          // Fitted weights: walk-forward ridge of 1M forward returns on the voters' as-of scores (a proposal, applied only on click).
          let fit: ValidationEntry["fit"];
          if (byJudge && merged.parts) {
            const voterIdx = voterSpecs.map(({ k }) => k);
            const rowsFit = buildFitRows(panel, merged, set.specs.length, voterIdx, cfg.aggregation, set.tau, set.confMin, returnSeries, cal.horizons[0], within ? valGroups : undefined);
            const f = fitMemberWeights(rowsFit, voterIdx.length, 0.1);
            if (f) fit = { ...f, specs: set.specs, voterIdx };
          }
          entries.push({ label: set.label, presetId: set.presetId, basis: cfg.basis, freq: cfg.freq, aggregation: cfg.aggregation, tau: set.tau, confMin: set.confMin, wf, pw, n: usable.length, ms: Math.round(performance.now() - t0), groups: within ? valGroups.length : undefined, level: within ? pairingLevelLabel : undefined, byJudge, fit });
          setValEntries(entries.slice());
        }
      } finally { pool.terminate(); }
      if (valCancelRef.current) setValNote("Validation cancelled.");
      // Open the judge with the strongest 1M IC t-stat first.
      let best = 0;
      entries.forEach((en, i) => { if ((en.wf.summaries[0].icT ?? -99) > (entries[best].wf.summaries[0].icT ?? -99)) best = i; });
      setValOpen(best);
    } catch (e: any) {
      setValNote(e?.message ?? String(e));
    } finally { setValBusy(false); setValProgress(null); }
  }, [result?.legs, legs, cfg, valYears, valAll, presetLabel, activeSpecs, loadCloses, loadJudgeSeries, judgeSeries.length, within, effConfMin, pairing, groupOf, pairingLevelLabel, effBasisMode, combineCfg, effLadder, runLadderValidation]);

  // ── Pair detail overlay ──────────────────────────────────────────────────
  const [detail, setDetail] = useState<{ a: string; b: string } | null>(null);
  const [detailIndicators, setDetailIndicators] = usePersistedState<Record<string, ActiveIndicators>>("reit-viz:pair-rank:detail-indicators", {});
  const ensureCloses = useCallback(async (syms: string[]) => {
    const bulkAt = bulkPanelsRef.current;
    if (bulkAt) for (const s of syms) {
      const at = bulkAt.at.get(s);
      if (at && !closesRef.current.has(s)) closesRef.current.set(s, legSeries(bulkAt.panels[at[0]], at[1], bulkAt.log));
    }
    const missing = syms.filter((s) => !closesRef.current.has(s));
    if (!missing.length) { if (bulkAt) setClosesVersion((v) => v + 1); return; }
    const basis = result?.basis ?? cfg.basis;
    const spread = (result ? result.basisMode ?? "ratio" : effBasisMode) === "spread";
    const freq0 = result?.freq ?? effFreq;
    const freq: Frequency = freq0 === "hourly" ? "hourly" : "daily";
    await Promise.all(missing.map(async (s) => { try { closesRef.current.set(s, await loadPairSeries(s, basis, spread ? "spread" : "ratio", freq)); } catch { /* skip */ } }));
    setClosesVersion((v) => v + 1);
  }, [result?.basis, result?.basisMode, result?.freq, cfg.basis, effFreq, effBasisMode]);
  /** Ladder results with an H rung chart that rung off the 60m closes (kept apart from the daily basis). */
  const resultHasHourlyRung = !!result?.rungs?.some((r) => r.freq === "hourly") && result?.freq !== "hourly";
  const ensureHourlyCloses = useCallback(async (syms: string[]) => {
    if (!resultHasHourlyRung || !result) return;
    const missing = syms.filter((s) => !hourlyClosesRef.current.has(s));
    if (!missing.length) return;
    const spread = (result.basisMode ?? "ratio") === "spread";
    await Promise.all(missing.map(async (s) => { try { hourlyClosesRef.current.set(s, await loadPairSeries(s, result.basis, spread ? "spread" : "ratio", "hourly")); } catch { /* skip */ } }));
    setClosesVersion((v) => v + 1);
  }, [resultHasHourlyRung, result]);
  const detailSpread = (result ? result.basisMode ?? "ratio" : effBasisMode) === "spread";
  useEffect(() => { if (detail) { void ensureCloses([detail.a, detail.b]); void ensureHourlyCloses([detail.a, detail.b]); } }, [detail, ensureCloses, ensureHourlyCloses]);
  const detailData = useMemo(() => {
    if (!detail) return null;
    const ca0 = closesRef.current.get(detail.a), cb0 = closesRef.current.get(detail.b);
    if (!ca0 || !cb0) return null;
    const ratio = pairSeriesOf(ca0, cb0, detailSpread);
    const n = ratio.length; const pre = new Float64Array(n + 1), pre2 = new Float64Array(n + 1);
    for (let i = 0; i < n; i++) { pre[i + 1] = pre[i] + ratio[i].value; pre2[i + 1] = pre2[i] + ratio[i].value ** 2; }
    const z = ratio.map((pt, i) => {
      const cnt = i + 1; if (cnt < 60) return { time: pt.time, value: null as number | null };
      const mean = pre[i + 1] / cnt; const v = Math.max(0, (pre2[i + 1] - cnt * mean * mean) / (cnt - 1)); const sd = Math.sqrt(v);
      return { time: pt.time, value: sd > 0 ? (pt.value - mean) / sd : null };
    });
    return { ratio, z, legA: sessionCloses(ca0), legB: sessionCloses(cb0) };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [detail, closesVersion, detailSpread]);
  const detailVerdict = useMemo(() => {
    if (!detail || !result || !matrix) return null;
    const i = result.legs.indexOf(detail.a), j = result.legs.indexOf(detail.b);
    if (i < 0 || j < 0) return null;
    const p = pairIndex(result.n, i, j);
    const why = result.whys?.[p] ?? "(re-run to see the judge breakdown)";
    const parts = result.parts ? result.specs.map((sp, k) => ({ spec: sp, v: (i < j ? 1 : -1) * result.parts![p * result.specs.length + k] })) : [];
    const k = i * result.n + j;
    const rungs = result.rungs?.map((r) => ({ freq: r.freq, s: r.s[k], conf: r.conf[k], why: r.whys?.[p] ?? null })) ?? null;
    return { s: matrix.s[k], conf: matrix.conf[k], rawS: result.s[k], why, parts, bars: result.bars[p], i, j, rungs, align: result.align?.[k] ?? null };
  }, [detail, result, matrix]);
  /** Plan L2: one stacked chart per rung — M/W/D rungs show the daily pair series at the rung's display
   *  frequency; the H rung shows the session closes of the 60m series it was judged on. */
  const detailStack = useMemo(() => {
    if (!detail || !result || !detailVerdict?.rungs || !detailData) return null;
    const hA = hourlyClosesRef.current.get(detail.a), hB = hourlyClosesRef.current.get(detail.b);
    const hourly = hA && hB ? pairSeriesOf(hA, hB, detailSpread) : null;
    const decidedAt = (s: number, c: number) => Math.abs(s) >= cfg.tau && c >= effConfMin;
    const presets = result.ladder?.presets;
    return detailVerdict.rungs.map((rg, k) => {
      const data = rg.freq === "hourly" ? hourly ?? [] : detailData.ratio;
      const preset = presets?.[rg.freq] && presets[rg.freq] !== "run" ? ` · ${PRESET_SHORT[presets[rg.freq]!] ?? presets[rg.freq]}` : "";
      const tone = !decidedAt(rg.s, rg.conf) ? "text-muted-foreground" : rg.s >= 0 ? "text-emerald-400" : "text-rose-400";
      return {
        id: `pr-rung-${rg.freq}`,
        title: `${k === 0 ? "Top rung " : "Rung "}${FREQ_LABEL[rg.freq]}${preset}: ${detail.a} ${detailSpread ? "−" : "/"} ${detail.b}${rg.freq === "hourly" ? " · 60m run, session closes" : ""} (${data.length} pts)`,
        data,
        freq: (rg.freq === "weekly" || rg.freq === "monthly" ? rg.freq : "chart") as PairChartFreq,
        testid: `prk-detail-rung-${rg.freq}`,
        caption: (
          <>
            <span className={`font-mono font-semibold ${tone}`}>{FREQ_LABEL[rg.freq]} {decidedAt(rg.s, rg.conf) ? (rg.s >= 0 ? `${detail.a} ▸ ${detail.b}` : `${detail.b} ▸ ${detail.a}`) : "neutral"} · s {fmtS(rg.s)} · conf {Math.round(rg.conf * 100)}%</span>
            {k === 0 && detailVerdict.align != null && <span className="text-muted-foreground">aligned {detailVerdict.align}/{detailVerdict.rungs!.length}</span>}
            {rg.why && <span className="text-muted-foreground whitespace-pre-wrap">{rg.why}</span>}
          </>
        ),
      };
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [detail, result, detailVerdict, detailData, detailSpread, closesVersion, cfg.tau, effConfMin]);

  // ── Triangle inspector selection ─────────────────────────────────────────
  const [triSel, setTriSel] = useState<number | null>(null);
  const triPairs: TrianglePair[] | null = useMemo(() => {
    if (!result || !matrix || !derived || triSel === null) return null;
    const t = derived.census.top[triSel]; if (!t) return null;
    const mk = (top: number, bottom: number): TrianglePair => {
      const p = pairIndex(result.n, top, bottom);
      return { top: result.legs[top], bottom: result.legs[bottom], s: matrix.s[top * result.n + bottom], conf: matrix.conf[top * result.n + bottom], why: result.whys?.[p] ?? "" };
    };
    return [mk(t.a, t.b), mk(t.b, t.c), mk(t.c, t.a)];
  }, [result, matrix, derived, triSel]);
  useEffect(() => { if (triPairs) void ensureCloses(triPairs.flatMap((p) => [p.top, p.bottom])); }, [triPairs, ensureCloses]);
  useEffect(() => { setTriSel(null); }, [result?.ranAt]);

  // ── Ranking table ────────────────────────────────────────────────────────
  const [tab, setTab] = useState<Tab>("rank");
  // Setups tab settings live here (not in the tab) so they save / restore with the workspace.
  const [setupsSettings, setSetupsSettings] = useState<SetupsSettings>(loadSetupsSettings);
  // MA used by the pair detail's "legs vs MA" strip — saved with the workspace.
  const [pairMaCfg, setPairMaCfg] = useState<PairMaCfg>(loadPairMaCfg);
  const [expanded, setExpanded] = usePersistedExpanded<string | null>("pair-rank", null);
  const sort = useTableSort<any>("", "asc", "desc", "pair-rank");
  const grpCollapse = useCollapsedGroups("reit-viz:pair-rank:collapsed-v1");
  // Live seasonal windows + their course (shared scan with Seasonal Patterns; lib/liveCourse).
  const { index: courseIdx } = useLiveCourses(!!result);
  // Chart says: each leg's own-chart up / down from the nightly file (absolute; the ranks are relative).
  const { get: dirOf } = useAbsDirection(result?.legs);
  const rows = useMemo(() => {
    if (!result || !derived) return [];
    const grouped = !!result.groups;
    const sizeOf = new Map((derived.groupInfo ?? []).map((g) => [g.label, g.size]));
    // Pooled view lists every name by its within-group percentile (group winners first);
    // the by-group view lists groups in label order with ranks inside each.
    return (pooled ? derived.pooledOrder : derived.order).map((idx, r) => {
      const st = derived.stats[idx]; const t = result.legs[idx]; const meta = metaMap.get(t);
      const prior = (pooled ? priorPooled.get(t) : priorRank.get(t)) ?? null;
      const group = grouped ? derived.groupOfIdx[idx] : cfg.groupBy === "none" ? "" : ((meta as any)?.[cfg.groupBy] || "— unclassified —");
      const groupSize = grouped ? (sizeOf.get(group) ?? 0) : result.n;
      const rank = pooled ? derived.pooledRank[idx] : grouped ? derived.groupRank[idx] : r + 1;
      const altIn = altRanks && altRanks.groupRank[idx] > 0; // in a group at the rank-columns level
      return {
        idx, ticker: t, rank, name: meta?.name ?? "", group, groupSize,
        groupRank: grouped ? derived.groupRank[idx] : altIn ? altRanks!.groupRank[idx] : null,
        pct: derived.pct ? derived.pct[idx] : altIn ? altRanks!.pct[idx] : null,
        pooled: grouped ? derived.pooledRank[idx] : altIn ? altRanks!.pooledRank[idx] : null,
        altGroup: altRanks ? altRanks.labelOf[idx] : "", altSize: altRanks ? (altRanks.sizeOf.get(altRanks.labelOf[idx]) ?? 0) : 0,
        ...(judgeRanks ? Object.fromEntries(judgeRanks.rank.map((arr, k) => [`j${k}`, arr[idx] || null])) : {}),
        ...(rungRanks ? { ...Object.fromEntries(rungRanks.rank.map((arr, k) => [`rung${k}`, arr[idx] || null])), align: rungRanks.align[idx] } : {}),
        // Within mode: cross-group cells are "no pair", so neutral = group-mates not decided.
        score: st.score, wins: st.wins, losses: st.losses, neutral: grouped ? Math.max(0, groupSize - 1 - st.wins - st.losses) : st.neutral, margin: st.avgMargin, agree: st.decided ? st.agreement : null, // no decided pairs = nothing to agree (engine reports 1)
        best: st.bestPair, worst: st.worstPair, prior, delta: prior === null ? null : prior - rank,
        bestT: st.bestPair === null ? null : result.legs[st.bestPair], worstT: st.worstPair === null ? null : result.legs[st.worstPair],
        // Course: the name's live seasonal window on the favoured side (top half of its group / the run → bullish).
        ...(() => {
          const pos = grouped ? derived.groupRank[idx] : r + 1, size = grouped ? groupSize : result.n;
          const lc = liveCourseFor(courseIdx, t, pos <= size / 2);
          return { course: lc, courseShare: courseShare(lc?.c), courseRest: lc?.c.restMean ?? null };
        })(),
        dir: dirOf(t),
      };
    });
  }, [result, derived, metaMap, priorRank, priorPooled, cfg.groupBy, pooled, altRanks, judgeRanks, rungRanks, courseIdx, dirOf]);
  const rankCtx = useMemo<PrkRankCtx>(() => ({ aggregation: cfg.aggregation, grouped: !!result?.groups, pooledView: pooled, level: pooledLevelLabel }), [cfg.aggregation, result?.groups, pooled, pooledLevelLabel]);
  const rankFilterCols = useMemo(() => rankFilterColumns(rankCtx, !!altRanks), [rankCtx, altRanks]);
  const cf = useColumnFilters(rankFilterCols, { persistKey: "pair-rank" });
  const filteredRows = useMemo(() => cf.apply(rows), [cf.apply, rows]);
  const sortedRows = useMemo(() => sort.sortKey ? sort.apply(filteredRows, (row, key) => {
    switch (key) {
      case "ticker": case "name": case "group": return row[key];
      case "best": return row.best === null ? null : result!.legs[row.best];
      case "worst": return row.worst === null ? null : result!.legs[row.worst];
      case "course": return row.courseShare as number | null;
      case "rest": return row.courseRest as number | null;
      case "chart": return directionSort(row.dir);
      default: return row[key] as number | null;
    }
  }) : filteredRows, [filteredRows, sort, result]);
  // Within-group runs are ALWAYS grouped by the pairing level (a within-group
  // rank under any other grouping would be meaningless); otherwise the user's
  // display grouping applies.
  const groups = useMemo(() => {
    const grouped = !!result?.groups;
    if (pooled) return null; // one flat list
    if (!grouped && cfg.groupBy === "none") return null;
    const m = new Map<string, typeof sortedRows>();
    for (const r of sortedRows) { const arr = m.get(r.group) ?? []; arr.push(r); m.set(r.group, arr); }
    // Group header info (pairs / consistency) when the display grouping IS a tournament
    // grouping: a within run, or an all-pairs run grouped by its rank-columns level.
    const infoSrc = derived?.groupInfo ?? (altRanks && cfg.groupBy === rankColsLevel ? altRanks.info : []);
    const info = new Map(infoSrc.map((g) => [g.label, g]));
    const out = [...m.entries()].map(([label, members]) => ({ label, members, best: Math.min(...members.map((x) => x.rank)), avg: members.reduce((s, x) => s + x.rank, 0) / members.length, info: info.get(label) ?? null }));
    return grouped ? out.sort((a, b) => a.label.localeCompare(b.label)) : out.sort((a, b) => a.avg - b.avg);
  }, [sortedRows, cfg.groupBy, result?.groups, derived?.groupInfo, pooled, altRanks, rankColsLevel]);

  // Lines the table would draw, for row windowing on a large run.
  const rankLines = useMemo(() => {
    const start = new Map<string, number>();
    let count = 0;
    for (const g of groups ?? [{ label: "", members: sortedRows }]) {
      start.set(g.label, count);
      if (groups) count++;
      if (!groups || !grpCollapse.isCollapsed(g.label)) count += g.members.length;
    }
    return { start, count };
  }, [groups, sortedRows, grpCollapse.isCollapsed]);

  // ── Calls / hand-off ─────────────────────────────────────────────────────
  const [callMin, setCallMin] = useState(0.3);
  const [callMax, setCallMax] = useState(60);
  // Plan L2: ladder results show each call's rung verdicts + alignment badge, filter by min alignment
  // (default R−1 = at most one dissenter) and offer the "Pullbacks" entry list (top decided, lowest opposed).
  const [callsView, setCallsView] = useState<"calls" | "pullbacks">("calls");
  const [callMinAlign, setCallMinAlign] = useState<number | null>(null);
  const ladderR = result?.rungs?.length ?? 0;
  const effMinAlign = ladderR ? Math.min(ladderR, Math.max(0, callMinAlign ?? ladderR - 1)) : 0;
  /** Rung readings for an ORIENTED pair (winner i over loser j): s > 0 means the rung agrees with the call. */
  const rungReads = useCallback((i: number, j: number) => {
    if (!result?.rungs) return null;
    const n = result.n, k = i * n + j;
    const reads = result.rungs.map((r) => { const s = r.s[k], c = r.conf[k]; return { freq: r.freq, s, conf: c, decided: Math.abs(s) >= cfg.tau && c >= effConfMin }; });
    const top = reads[0], low = reads[reads.length - 1];
    const align = result.align?.[k] ?? 0;
    const pullback = top.decided && low.decided && Math.sign(low.s) === -Math.sign(top.s);
    return { reads, align, pullback, topDecided: top.decided };
  }, [result, cfg.tau, effConfMin]);
  const callRows = useMemo(() => {
    if (!derived) return [];
    const base = derived.calls.filter((c) => c.s >= callMin);
    const rows = ladderR ? base.filter((c) => (result!.align?.[c.i * result!.n + c.j] ?? 0) >= effMinAlign) : base;
    return rows.slice(0, callMax);
  }, [derived, callMin, callMax, ladderR, effMinAlign, result]);
  /** Pullbacks (plan L2): the classic entry list — top rung decided, lowest rung currently opposing it,
   *  ordered by the top rung's strength. Intra-group pairs only. Raw rung reads (overrides act on the combined matrix). */
  const pullbackRows = useMemo(() => {
    if (!result?.rungs || !derived || result.rungs.length < 2) return [];
    const n = result.n, top = result.rungs[0], low = result.rungs[result.rungs.length - 1];
    const out: Array<{ i: number; j: number; top: number; low: number; align: number }> = [];
    for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
      if (derived.groupOfIdx[i] !== derived.groupOfIdx[j]) continue;
      const k = i * n + j;
      const ts = top.s[k], tc = top.conf[k], ls = low.s[k], lc = low.conf[k];
      if (Math.abs(ts) < cfg.tau || tc < effConfMin || Math.abs(ls) < cfg.tau || lc < effConfMin) continue;
      if (Math.sign(ls) !== -Math.sign(ts)) continue;
      const w = ts > 0 ? i : j, l = ts > 0 ? j : i;
      out.push({ i: w, j: l, top: Math.abs(ts), low: -Math.abs(ls), align: result.align?.[k] ?? 0 });
    }
    out.sort((a, b) => b.top - a.top);
    return out.slice(0, callMax);
  }, [result, derived, cfg.tau, effConfMin, callMax]);
  /** Weekly Ranks hand-off note: the ladder plus each pin's alignment (plan L2). */
  const pinsNote = useCallback((pins: Array<[string, string]>): string | undefined => {
    if (!result?.rungs || !result.ladder) return undefined;
    const R = result.rungs.length;
    let full = 0, pull = 0;
    const lines = pins.map(([a, b]) => {
      const i = result.legs.indexOf(a), j = result.legs.indexOf(b);
      const rr = i >= 0 && j >= 0 ? rungReads(i, j) : null;
      if (!rr) return `${a} ▸ ${b}`;
      if (rr.align >= R) full++; else if (rr.pullback) pull++;
      return `${a} ▸ ${b} ${rr.align}/${R}${rr.pullback ? " pullback" : ""} (${rr.reads.map((x) => `${FREQ_LABEL[x.freq]} ${fmtS(x.s)}`).join(" · ")})`;
    });
    return [`Pair Rank ${ladderLabel(result.ladder)} ${result.ladder.rule}${result.ladder.presets ? ` (${ladderPresetLabel(result.ladder)})` : ""} · ${pins.length} pins: ${full} aligned ${R}/${R}, ${pull} pullback (lowest rung opposed), ${pins.length - full - pull} other · min alignment ${effMinAlign}/${R}`, ...lines].join("\n");
  }, [result, rungReads, effMinAlign]);
  /** Ranked members of one group of a within-group result (display order). */
  const groupOrder = (label: string): string[] => {
    if (!result || !derived) return [];
    if (result.groups) return derived.order.filter((i) => derived.groupOfIdx[i] === label).map((i) => result.legs[i]);
    // All-pairs run with rank columns: the group's own tournament order (sub-matrix), not the in-scope order restricted to it.
    const gi = altRanks ? altRanks.groups.findIndex((g) => g.label === label) : -1;
    return gi >= 0 ? altRanks!.groupOrders[gi].map((i) => result.legs[i]) : [];
  };
  /** Group label of a leg index under whichever grouping is in play. */
  const labelAt = (i: number): string => (result?.groups ? derived?.groupOfIdx[i] ?? "" : altRanks?.labelOf[i] ?? "");
  /** One Weekly Ranks list for one group: its order + its contradiction-free strongest calls as pins. */
  const groupImport = (label: string): WeeklyRanksImport | null => {
    if (!result || !derived) return null;
    const order = groupOrder(label);
    if (order.length < 2) return null;
    const pins: Array<[string, string]> = [];
    for (const c of derived.calls.filter((x) => x.s >= callMin && labelAt(x.i) === label && labelAt(x.j) === label).slice(0, callMax)) {
      const cand: Array<[string, string]> = [...pins, [result.legs[c.i], result.legs[c.j]]];
      if (analyzeConviction({ order, pins: cand }).hasContradiction) continue;
      pins.push([result.legs[c.i], result.legs[c.j]]);
    }
    return { name: `Pair Rank · ${result.presetLabel} · ${label} · ${todayStr()}`, legs: order, order, pins, note: pinsNote(pins) };
  };
  const sendGroupToWeeklyRanks = (label: string) => { const imp = groupImport(label); if (imp) stashWeeklyRanksImport(imp); };
  /** The pooled individual ranking as ONE list. Pins stay intra-group (the only judged pairs);
   *  they can never contradict the pooled order because it preserves each group's order. */
  const pooledImport = (): WeeklyRanksImport | null => {
    if (!result || !derived || !pooledOrderIdx) return null;
    const order = pooledOrderIdx.map((i) => result.legs[i]);
    const pins: Array<[string, string]> = [];
    // Intra-group calls only — the only pairs a pooled order was built from.
    for (const c of derived.calls.filter((x) => x.s >= callMin && labelAt(x.i) !== "" && labelAt(x.i) === labelAt(x.j)).slice(0, callMax)) {
      const cand: Array<[string, string]> = [...pins, [result.legs[c.i], result.legs[c.j]]];
      if (analyzeConviction({ order, pins: cand }).hasContradiction) continue;
      pins.push([result.legs[c.i], result.legs[c.j]]);
    }
    return { name: `Pair Rank · ${result.presetLabel} · pooled within ${pooledLevelLabel} · ${todayStr()}`, legs: order, order, pins, note: pinsNote(pins) };
  };
  const sendToWeeklyRanks = () => {
    if (!result || !derived) return;
    // The concatenated display order of a within-group run is NOT a cross-group
    // preference: one list per group, never one list over all groups.
    if (result.groups) { stashWeeklyRanksImport(result.groups.map((g) => groupImport(g.label)).filter((x): x is WeeklyRanksImport => !!x)); return; }
    const order = derived.order.map((i) => result.legs[i]);
    const pins: Array<[string, string]> = []; let skipped = 0;
    for (const c of callRows) {
      const cand: Array<[string, string]> = [...pins, [result.legs[c.i], result.legs[c.j]]];
      if (analyzeConviction({ order, pins: cand }).hasContradiction) { skipped++; continue; }
      pins.push([result.legs[c.i], result.legs[c.j]]);
    }
    stashWeeklyRanksImport({ name: `Pair Rank · ${result.presetLabel} · ${todayStr()}`, legs: result.legs, order, pins, note: pinsNote(pins) });
    if (skipped) setNote(`${skipped} call(s) skipped because they would contradict earlier ones.`);
  };
  const wrCompare = useMemo(() => {
    if (!result || !derived || !compareWr) return null;
    const l = wrLists.find((x) => x.id === compareWrKey); if (!l) return null;
    return compareRankings(derived.order.map((i) => result.legs[i]), l.order);
  }, [result, derived, compareWr, compareWrKey, wrLists]);
  const cfCalls = useColumnFilters(CALLS_COLUMNS, { persistKey: "pair-rank-calls" });
  const moverBase = useMemo(() => (wrCompare ? wrCompare.movers.filter((m) => m.from !== null) : []), [wrCompare]);
  const moverRows = useMemo(() => cfCalls.apply(moverBase), [cfCalls.apply, moverBase]);

  // ── Workspace save/restore. Settings only: the run result (runResultsState)
  // is a large output, and overrides/snapshots/Weekly Ranks lists are server-pref
  // libraries — only the selected comparison snapshot / list is captured. ──
  const collapsedRef = useRef(grpCollapse.collapsed);
  collapsedRef.current = grpCollapse.collapsed;
  const serializePairRank = useCallback(() => ({
    basketId: basketScope.basketId,
    classFilters: serializeClassFilters(classFilters),
    legEdits,
    cfg,
    showJudgeEditor,
    compareId,
    compareWr,
    valYears,
    valAll,
    detailIndicators,
    tab,
    sortKey: sort.sortKey,
    sortDir: sort.sortDir,
    collapsedGroups: [...grpCollapse.collapsed],
    colFilters: cf.filters,
    callsColFilters: cfCalls.filters,
    callMin,
    callMax,
    universePin: universePin.serialize(),
    setups: setupsSettings,
    pairMa: pairMaCfg,
  }), [basketScope.basketId, classFilters, legEdits, cfg, showJudgeEditor, compareId, compareWr, valYears, valAll,
    detailIndicators, tab, sort.sortKey, sort.sortDir, grpCollapse.collapsed, cf.filters, cfCalls.filters, callMin, callMax, universePin.serialize, setupsSettings, pairMaCfg]);
  const { setBasketId: setPrBasketId } = basketScope;
  const { setSort: setPrSort } = sort;
  const { toggle: togglePrGroup } = grpCollapse;
  const restorePairRank = useCallback((s: any) => {
    if (!s) return;
    if (typeof s.basketId === "string") setPrBasketId(s.basketId);
    if (s.classFilters !== undefined) setClassFilters(deserializeClassFilters(s.classFilters));
    if (s.legEdits && Array.isArray(s.legEdits.extras) && Array.isArray(s.legEdits.removed)) {
      setLegEdits({ extras: s.legEdits.extras, removed: s.legEdits.removed });
    }
    if (s.cfg && typeof s.cfg === "object") setCfg({ ...DEFAULT_CFG, ...s.cfg });
    if (typeof s.showJudgeEditor === "boolean") setShowJudgeEditor(s.showJudgeEditor);
    if (typeof s.compareId === "string") setCompareId(s.compareId);
    if (typeof s.compareWr === "string") setCompareWr(s.compareWr);
    if (typeof s.valYears === "number" && Number.isFinite(s.valYears)) setValYears(s.valYears);
    if (typeof s.valAll === "boolean") setValAll(s.valAll);
    if (s.detailIndicators && typeof s.detailIndicators === "object" && !Array.isArray(s.detailIndicators)) setDetailIndicators(s.detailIndicators);
    if (TAB_KEYS.includes(s.tab)) setTab(s.tab);
    if (typeof s.sortKey === "string" && (s.sortDir === "asc" || s.sortDir === "desc")) setPrSort(s.sortKey, s.sortDir);
    if (Array.isArray(s.collapsedGroups)) {
      const want = new Set<string>(s.collapsedGroups.filter((k: any) => typeof k === "string"));
      const cur = collapsedRef.current;
      for (const k of cur) if (!want.has(k)) togglePrGroup(k);
      for (const k of want) if (!cur.has(k)) togglePrGroup(k);
    }
    if (s.colFilters !== undefined) cf.setAll(s.colFilters);
    if (s.callsColFilters !== undefined) cfCalls.setAll(s.callsColFilters);
    if (typeof s.callMin === "number" && Number.isFinite(s.callMin)) setCallMin(s.callMin);
    if (typeof s.callMax === "number" && Number.isFinite(s.callMax)) setCallMax(s.callMax);
    if ("universePin" in s) universePin.hydrate(s.universePin);
    if (s.setups && typeof s.setups === "object") setSetupsSettings(normalizeSetupsSettings(s.setups));
    if (s.pairMa && typeof s.pairMa === "object") setPairMaCfg(normalizePairMaCfg(s.pairMa));
  }, [setPrBasketId, setClassFilters, setLegEdits, setCfg, setValYears, setValAll, setDetailIndicators, setPrSort, togglePrGroup, cf.setAll, cfCalls.setAll, universePin.hydrate]);
  useWorkspaceTab("pair-rank", serializePairRank, restorePairRank);
  // Declared after the restore so the alias wins; re-runs per entrance (the instance
  // survives hash navigation between /pair-rank and /pair-ratios).
  useEffect(() => { if (initialTab) setTab(initialTab); }, [initialTab]);

  const asOfData = useValuationAsOf();
  const valMetrics = [cfg.basis, ...activeSpecs.map((s) => s.series?.metric)];
  const exportCsv = () => {
    if (!result) return;
    const asOfCols = asOfCsvCols(asOfData, [result.basis]);
    const jrHead = [
      ...(rungRanks ? [...rungRanks.freqs.map((f) => `rank_${f}`), "aligned"] : []),
      ...(judgeRanks ? judgeRanks.labels.map((l, k) => JSON.stringify(`rank_judge${k + 1}_${l.label}${l.series ? ` @ ${l.series}` : ""}`)) : []),
    ];
    const head = ["rank", "ticker", "name", "score", "wins", "losses", "neutral", "avg_margin", "agreement", "prior_rank", "delta", "group", "group_size", "group_rank", "group_pct", "pooled_rank", ...jrHead, "course_window", "course_side", "course_against", "course_finished", "course_of", "course_rest_pct", "chart_says", ...asOfCols.headers];
    const lines = filteredRows.map((r) => [r.rank, r.ticker, JSON.stringify(r.name), r.score.toFixed(4), r.wins, r.losses, r.neutral, r.margin.toFixed(4), r.agree == null ? "" : r.agree.toFixed(3), r.prior ?? "", r.delta ?? "", JSON.stringify(r.group), r.groupSize, r.groupRank ?? "", r.pct == null ? "" : r.pct.toFixed(4), r.pooled ?? "", ...(rungRanks ? [...rungRanks.freqs.map((_, k) => (r as any)[`rung${k}`] ?? ""), (r as any).align == null ? "" : ((r as any).align as number).toFixed(2)] : []), ...(judgeRanks ? judgeRanks.labels.map((_, k) => (r as any)[`j${k}`] ?? "") : []), ...(r.course ? [JSON.stringify(r.course.label), r.course.bull ? "bull" : "bear", r.course.c.against ? 1 : 0, r.course.c.against ? r.course.c.recovered : r.course.c.held, r.course.c.against ? r.course.c.nAgainst : r.course.c.nOnTrack, r.course.c.restMean == null ? "" : r.course.c.restMean.toFixed(4)] : ["", "", "", "", "", ""]), JSON.stringify(directionCsv(r.dir)), ...asOfCols.row(r.ticker)].join(","));
    const blob = new Blob([[head.join(","), ...lines].join("\n")], { type: "text/csv" });
    // The run's bars in the file name (W and D exports used to look identical).
    const freqTag = result.ladder ? `ladder-${result.ladder.rungs.map((f) => FREQ_LABEL[f]).join("")}` : (FREQ_LABEL[result.freq] ?? "D");
    const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = `pair_rank_${freqTag}_${todayStr()}.csv`; a.click();
  };

  // ── Judge editor helpers ─────────────────────────────────────────────────
  const allJudgeDefs = useMemo(() => [...JUDGES, ...Object.values(judgeExtras(activeSpecs))], [activeSpecs]);
  const updateSpec = (k: number, p: Partial<JudgeSpec>) => patch({ presetId: "custom", customSpecs: activeSpecs.map((s, i) => (i === k ? { ...s, ...p } : s)) });
  const removeSpec = (k: number) => patch({ presetId: "custom", customSpecs: activeSpecs.filter((_, i) => i !== k) });
  // ── Composites library (server pref) + antisymmetry self-check (plan C6) ──
  const [composites, setComposites] = useState<SavedComposite[]>([]);
  const compHydrated = useRef(false);
  useEffect(() => {
    let cancelled = false;
    void loadServerPref<{ composites: SavedComposite[] }>(COMPOSITES_KEY).then((v) => { if (!cancelled) { if (v && Array.isArray(v.composites)) setComposites(v.composites); compHydrated.current = true; } });
    return () => { cancelled = true; };
  }, []);
  useEffect(() => { if (compHydrated.current) saveServerPref(COMPOSITES_KEY, { composites }); }, [composites]);
  // ── Custom Judge Builder (docs/pair-rank-judge-builder-plan.md B3) ──
  const [judgeLib, setJudgeLib] = useState<SavedJudge[]>([]);
  const libHydrated = useRef(false);
  useEffect(() => {
    let cancelled = false;
    void loadServerPref<{ judges: SavedJudge[] }>(JUDGES_LIB_KEY).then((v) => { if (!cancelled) { if (v && Array.isArray(v.judges)) setJudgeLib(v.judges); libHydrated.current = true; } });
    return () => { cancelled = true; };
  }, []);
  useEffect(() => { if (libHydrated.current) saveServerPref(JUDGES_LIB_KEY, { judges: judgeLib }); }, [judgeLib]);
  const saveLibJudge = (j: SavedJudge) => setJudgeLib((prev) => { const i = prev.findIndex((x) => x.name === j.name); return i >= 0 ? prev.map((x, k) => (k === i ? { ...j, id: x.id } : x)) : [...prev, j]; });
  const deleteLibJudge = (name: string) => setJudgeLib((prev) => prev.filter((x) => x.name !== name));
  const [builderOpen, setBuilderOpen] = useState(false);
  const [builderEdit, setBuilderEdit] = useState<{ k: number; pipe: IndicatorPipe; sign: 1 | -1 } | null>(null);
  /** A pipe handed over from Charts (chip menu › Use as Pair Rank judge) — opens the builder as a NEW judge. */
  const [builderSeed, setBuilderSeed] = useState<IndicatorPipe | null>(null);
  const builderInitial = useMemo(() => (builderEdit ? { pipe: builderEdit.pipe, sign: builderEdit.sign } : builderSeed ? { pipe: builderSeed, sign: 1 as const } : null), [builderEdit, builderSeed]);
  useEffect(() => {
    const open = (p: IndicatorPipe | null) => { if (!p) return; setBuilderEdit(null); setBuilderSeed(p); setShowJudgeEditor(true); setBuilderOpen(true); };
    open(takeBuilderPipe());
    // The event carries the pipe too, so a second module instance (HMR, another chunk) still hands it over.
    const onEvt = (e: Event) => open(takeBuilderPipe() ?? ((e as CustomEvent<IndicatorPipe>).detail ?? null));
    window.addEventListener(PAIR_RANK_BUILDER_EVENT, onEvt);
    return () => window.removeEventListener(PAIR_RANK_BUILDER_EVENT, onEvt);
  }, []);
  const openBuilder = (k: number | null) => {
    const sp = k === null ? null : activeSpecs[k];
    setBuilderEdit(sp?.pipe ? { k: k!, pipe: sp.pipe, sign: sp.sign } : null);
    setBuilderOpen(true);
  };
  const addPipeSpec = (pipe: IndicatorPipe, sign: 1 | -1, k: number | null = null) => {
    const prev = k === null ? null : activeSpecs[k];
    const spec = pipeSpec(pipe, { sign, weight: prev?.weight ?? 1, gateTo: prev?.gateTo, veto: prev?.veto });
    patch({ presetId: "custom", customSpecs: k === null ? [...activeSpecs, spec] : activeSpecs.map((s, i) => (i === k ? spec : s)) });
    setShowJudgeEditor(true);
  };
  const basisLabel = cfg.basis === "close" ? "price" : (BASIS_LABELS[cfg.basis] ?? cfg.basis);
  const builderPair = useMemo<[string, string] | null>(() => {
    if (result && derived && derived.order.length >= 2) return [result.legs[derived.order[0]], result.legs[derived.order[derived.order.length - 1]]];
    return legs.length >= 2 ? [legs[0], legs[1]] : null;
  }, [result, derived, legs]);
  const loadBuilderPreview = useCallback(async (a: string, b: string, pipe: IndicatorPipe): Promise<PreviewData | null> => {
    const basis = cfgRef.current.basis;
    const align = (A: TimeValue[], B: TimeValue[], f: (u: number, v: number) => number) => {
      const mb = new Map(B.map((q) => [q.time, q.value]));
      const dates: string[] = [], xs: number[] = [], la: number[] = [], lb: number[] = [];
      for (const q of A) { const v = mb.get(q.time); if (v === undefined) continue; const xv = f(q.value, v); if (!Number.isFinite(xv)) continue; dates.push(q.time); xs.push(xv); la.push(q.value); lb.push(v); }
      return { dates, x: Float64Array.from(xs), legA: Float64Array.from(la), legB: Float64Array.from(lb) };
    };
    if (pipe.source.mode === "legs") {
      const m = await loadLegPipeCloses([a, b], pipe, { basis, loadSeries: (ss, metric) => loadCloses(ss, metric, () => { /* preview */ }, "spread", new Map()) });
      const A = m.get(a), B = m.get(b); if (!A?.length || !B?.length) return null;
      const r = align(A, B, (u, v) => u - v); return r.x.length ? r : null;
    }
    const mode = pipe.source.mode;
    const m = await loadCloses([a, b], pipe.source.metric ?? basis, () => { /* preview */ }, mode, new Map());
    const A = m.get(a), B = m.get(b); if (!A?.length || !B?.length) return null;
    const r = align(A, B, mode === "ratio" ? (u, v) => (u > 0 && v > 0 ? Math.log(u / v) : NaN) : (u, v) => u - v);
    return r.x.length ? { x: r.x, dates: r.dates } : null;
  }, [loadCloses]);
  const [compName, setCompName] = useState("");
  const saveComposite = () => {
    const name = compName.trim(); if (!name) return;
    const entry: SavedComposite = { id: `cmp-${Date.now().toString(36)}`, name, specs: activeSpecs.map((s) => ({ ...s, params: s.params ? { ...s.params } : undefined, series: s.series ? { ...s.series } : undefined })), combine: combineCfg, savedAt: new Date().toISOString() };
    setComposites((prev) => { const i = prev.findIndex((c) => c.name === name); return i >= 0 ? prev.map((c, k) => (k === i ? { ...entry, id: c.id } : c)) : [...prev, entry]; });
  };
  const loadComposite = (c: SavedComposite) => { patch({ presetId: "custom", customSpecs: c.specs.map((s) => ({ ...s })), combine: { ...DEFAULT_COMBINE, ...(c.combine ?? {}) } }); setCompName(c.name); setShowJudgeEditor(true); };
  const deleteComposite = () => { const name = compName.trim(); setComposites((prev) => prev.filter((c) => c.name !== name)); };
  const [selfCheck, setSelfCheck] = useState<SelfCheckResult | null>(null);
  const runSelfCheck = () => {
    const extra = needsExtras(activeSpecs) ? judgeExtras(activeSpecs) : undefined;
    setSelfCheck(selfCheckAntisymmetry(activeSpecs, combineCfg, extra));
  };
  useEffect(() => { setSelfCheck(null); }, [currentJudgeHash]);
  // Value / estimates judges arrive with the series they were designed for (plan C1); the row's picker can change or clear it.
  const addSpec = (id: string) => {
    const def = allJudgeDefs.find((d) => d.id === id);
    patch({ presetId: "custom", customSpecs: [...activeSpecs, { id, weight: 1, sign: 1, ...(def?.defaultSeries ? { series: { ...def.defaultSeries } } : {}) }] });
  };

  // `picked`: a symbol from the Global button (the Add button passes its click event).
  const addTicker = (picked?: unknown) => {
    const t = (typeof picked === "string" ? picked : addText).trim().toUpperCase(); if (!t) return;
    setLegEdits((prev) => ({ extras: uniq([...prev.extras, t]), removed: prev.removed.filter((x) => x !== t) }));
    setAddText("");
  };
  const removeLeg = (t: string) => setLegEdits((prev) => ({ extras: prev.extras.filter((x) => x !== t), removed: uniq([...prev.removed, t]) }));

  // ─── Render ──────────────────────────────────────────────────────────────
  return (
    <div className="flex flex-col h-full bg-background overflow-hidden" data-testid="prk-root">
      {/* Toolbar */}
      <div className="flex items-center gap-2 px-3 py-2 border-b border-border bg-card/50 flex-wrap flex-shrink-0">
        <span className="text-sm font-bold flex items-center gap-1.5"><Swords className="w-4 h-4 text-primary" /> Pair Rank</span>
        <BasketScopeSelect scope={basketScope} />
        <div className="flex items-center gap-1">
          <Hinted id="prk-add-input"><Input value={addText} onChange={(e) => setAddText(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") addTicker(); }}
            placeholder="Add leg…" className="h-7 w-28 shrink-0 px-2 text-xs" data-testid="prk-add-input" /></Hinted>
          <Hinted id="prk-add-btn"><Button size="sm" variant="outline" className="h-7 px-2 text-xs" onClick={addTicker} data-testid="prk-add-btn">Add</Button></Hinted>
          <GlobalPickButton testId="prk-add-global" onPick={(sym) => addTicker(sym)} />
        </div>
        <Hinted id="prk-pairing"><label className="text-[11px] text-muted-foreground flex items-center gap-1">pairs
          <select
            value={within ? `within:${pairingLevel}` : "all"}
            onChange={(e) => { const v = e.target.value; patch({ pairing: v === "all" ? DEFAULT_PAIRING : { mode: "within", level: v.slice("within:".length), minGroup: within ? (pairing as { minGroup: number }).minGroup : 2 } }); }}
            className="h-7 bg-background border border-border rounded px-1 text-xs" data-testid="prk-pairing">
            <option value="all">All pairs in scope</option>
            {visibleLevelsOf(PAIRING_LEVELS, "value", undefined, tax).map((g) => <option key={g.value} value={`within:${g.value}`}>Within {g.label}</option>)}
          </select>
        </label></Hinted>
        {within && (
          <Hinted id="prk-pairing-min"><label className="text-[11px] text-muted-foreground flex items-center gap-1">min group
            <Input type="number" step="1" min={2} value={(pairing as { minGroup: number }).minGroup}
              onChange={(e) => patch({ pairing: { mode: "within", level: pairingLevel as string, minGroup: Math.max(2, Math.floor(+e.target.value || 2)) } })}
              className="h-7 w-14 text-xs" data-testid="prk-pairing-min" />
          </label></Hinted>
        )}
        <Hinted id="prk-scope-count"><span className="text-[11px] text-muted-foreground" data-testid="prk-scope-count">
          <b className="text-foreground">{legs.length}</b> legs{within && <> · <b className="text-foreground">{groupCount}</b> {groupCount === 1 ? "group" : "groups"}</>} → <b className="text-foreground">{P.toLocaleString()}</b> pairs
          {priceOnlyLegs > 0 && <span className="text-sky-300" data-testid="prk-price-only"> · {priceOnlyLegs.toLocaleString()} price-only</span>}
          {priceOnlyLegs > 0 && priceGate && <span className="text-amber-400" data-testid="prk-price-gate"> · {priceGate}</span>}
          {judgeSeries.length > 0 && <span title={judgeSeries.map(judgeSeriesKey).join(", ")} data-testid="prk-judge-series-count"> · +{judgeSeries.length} judge series ({(legs.length * (1 + judgeSeries.length)).toLocaleString()} fetches)</span>}
          {within && scopeSkipped.small.length > 0 && <span className="text-amber-400" title={scopeSkipped.small.join(", ")}> · {scopeSkipped.small.length} in groups under the minimum</span>}
          {within && scopeSkipped.unclassified.length > 0 && <span className="text-amber-400" title={scopeSkipped.unclassified.join(", ")}> · {scopeSkipped.unclassified.length} without a {pairingLevelLabel}</span>}
        </span></Hinted>
        <div className="h-5 w-px bg-border mx-0.5" />
        <div className="inline-flex rounded border border-border overflow-hidden h-7" data-testid="prk-mode">
          {(["single", "ladder"] as const).map((md, mi) => (
            <Hinted key={md} id={`prk-mode-${md}`}><button onClick={() => patch({ mode: md })} data-testid={`prk-mode-${md}`}
              className={`px-2 text-xs ${mi > 0 ? "border-l border-border" : ""} ${cfg.mode === md ? "bg-primary text-primary-foreground" : "bg-card hover:bg-muted text-muted-foreground"}`}>{md === "single" ? "Single" : "Ladder"}</button></Hinted>
          ))}
        </div>
        <HintExplainer id="prk-mode" />
        {cfg.mode !== "ladder" ? (
          <div className="inline-flex rounded border border-border overflow-hidden h-7" data-testid="prk-freq">
            {FREQUENCIES.map((f, fi) => (
              <Hinted key={f} id={`prk-freq-${f}`}><button onClick={() => patch(f === "hourly" && !hourlyBasisOk(cfg.basis) ? { freq: f, basis: "close" } : { freq: f })} data-testid={`prk-freq-${f}`}
                className={`px-2 text-xs ${fi > 0 ? "border-l border-border" : ""} ${cfg.freq === f ? "bg-primary text-primary-foreground" : "bg-card hover:bg-muted text-muted-foreground"}`}>{FREQ_LABEL[f]}</button></Hinted>
            ))}
          </div>
        ) : (
          <>
            <div className="inline-flex rounded border border-border overflow-hidden h-7" data-testid="prk-rungs">
              {RUNG_ORDER.map((f, fi) => {
                const on = (cfg.ladder?.rungs ?? DEFAULT_LADDER.rungs).includes(f);
                const toggle = () => {
                  const cur = sortRungs(cfg.ladder?.rungs ?? DEFAULT_LADDER.rungs);
                  const nextRungs = on ? cur.filter((x) => x !== f) : sortRungs([...cur, f]);
                  const p: Partial<PairRankConfig> = { ladder: { ...(cfg.ladder ?? DEFAULT_LADDER), rungs: nextRungs } };
                  if (!on && f === "hourly" && !hourlyBasisOk(cfg.basis)) p.basis = "close";
                  patch(p);
                };
                return (
                  <Hinted key={f} id={`prk-rung-${f}`}><button onClick={toggle} data-testid={`prk-rung-${f}`}
                    className={`px-2 text-xs ${fi > 0 ? "border-l border-border" : ""} ${on ? "bg-primary text-primary-foreground" : "bg-card hover:bg-muted text-muted-foreground"}`}>{FREQ_LABEL[f]}</button></Hinted>
                );
              })}
            </div>
            <Hinted id="prk-ladder-rule"><select value={cfg.ladder?.rule ?? "ladder"} onChange={(e) => patch({ ladder: { ...(cfg.ladder ?? DEFAULT_LADDER), rule: e.target.value as LadderRule } })} className="h-7 bg-background border border-border rounded px-1 text-xs" data-testid="prk-ladder-rule">
              {LADDER_RULES.map((r) => <option key={r.value} value={r.value} title={r.hint}>{r.label}</option>)}
            </select></Hinted>
            {/* Plan L4: each rung may score with its own preset; the classic setup is top = trend, lowest = fade (pullback). */}
            <div className="inline-flex items-center gap-1" data-testid="prk-rung-presets">
              {sortRungs(cfg.ladder?.rungs ?? DEFAULT_LADDER.rungs).map((f) => (
                <Hinted key={f} id={`prk-rung-preset-${f}`}><label className="text-[11px] text-muted-foreground flex items-center gap-0.5">{FREQ_LABEL[f]}
                  <select value={cfg.ladder?.presets?.[f] ?? "run"} data-testid={`prk-rung-preset-${f}`}
                    onChange={(e) => { const presets = { ...(cfg.ladder?.presets ?? {}) }; if (e.target.value === "run") delete presets[f]; else presets[f] = e.target.value; patch({ ladder: { ...(cfg.ladder ?? DEFAULT_LADDER), presets } }); }}
                    className="h-7 bg-background border border-border rounded px-1 text-xs max-w-[120px]">
                    <option value="run" title="The run's own composite: the 'looking for' preset plus any judge-editor edits">run judges</option>
                    {JUDGE_PRESETS.filter((p) => p.basis === (cfg.basis === "close" ? "close" : "multiple")).map((p) => <option key={p.id} value={p.id} title={p.question}>{p.label}</option>)}
                  </select>
                </label></Hinted>
              ))}
              <Hinted id="prk-ladder-classic"><Button size="sm" variant="outline" className="h-7 px-2 text-[11px]" data-testid="prk-ladder-classic"
                onClick={() => { const rungs = sortRungs(cfg.ladder?.rungs ?? DEFAULT_LADDER.rungs); patch({ ladder: { ...(cfg.ladder ?? DEFAULT_LADDER), rungs, rule: "confluence", presets: classicPresets(rungs) } }); }}>trend ▸ pullback</Button></Hinted>
              <HintExplainer id="prk-ladder-classic" />
            </div>
          </>
        )}
        {usesPeriods && (
          <Hinted id="prk-partial"><label className="text-[11px] text-muted-foreground flex items-center gap-1 cursor-pointer">
            <input type="checkbox" checked={!!cfg.partial} onChange={(e) => patch({ partial: e.target.checked })} data-testid="prk-partial" /> forming bar
          </label></Hinted>
        )}
        <Hinted id="prk-basis" hint={needHourly ? { does: HOURLY_BASIS_NOTE } : undefined}><label className="text-[11px] text-muted-foreground flex items-center gap-1">basis
          <MetricPicker
            value={cfg.basis}
            onChange={(m) => patch({ basis: m })}
            labelOf={(m) => BASIS_LABELS[m] ?? m}
            testId="prk-basis"
            triggerClassName="h-7 text-xs"
            disabled={needHourly}
          />
        </label></Hinted>
        <ValuationAsOfChip metrics={valMetrics} tickers={legsAll} testId="prk-asof-chip" />
        <Hinted id="prk-basis-mode"><label className="text-[11px] text-muted-foreground flex items-center gap-1">as
          <select value={cfg.basisMode ?? "auto"} onChange={(e) => patch({ basisMode: e.target.value as "auto" | BasisMode })} className="h-7 bg-background border border-border rounded px-1 text-xs" data-testid="prk-basis-mode">
            <option value="auto">auto → {effBasisMode}</option>
            <option value="ratio">ratio A/B</option>
            <option value="spread">spread A−B</option>
          </select>
        </label></Hinted>
        <Hinted id="prk-preset"><label className="text-[11px] text-muted-foreground flex items-center gap-1">looking for
          <select value={cfg.presetId} onChange={(e) => choosePreset(e.target.value)} className="h-7 bg-background border border-border rounded px-1 text-xs max-w-[190px]" data-testid="prk-preset">
            {JUDGE_PRESETS.map((p) => <option key={p.id} value={p.id} title={p.question}>{p.label}</option>)}
            <option value="custom">Custom composite…</option>
          </select>
        </label></Hinted>
        <HintExplainer id="prk-preset" />
        <Hinted id="prk-judge-editor-toggle"><Button size="sm" variant={showJudgeEditor ? "default" : "outline"} className="h-7 px-2 text-xs" onClick={() => setShowJudgeEditor((v) => !v)} data-testid="prk-judge-editor-toggle">Judges ({activeSpecs.length})</Button></Hinted>
        <Hinted id="prk-aggregation"><label className="text-[11px] text-muted-foreground flex items-center gap-1">aggregate
          <select value={cfg.aggregation} onChange={(e) => patch({ aggregation: e.target.value as Aggregation })} className="h-7 bg-background border border-border rounded px-1 text-xs" data-testid="prk-aggregation">
            <option value="mean">Mean margin</option>
            <option value="copeland">Copeland (W−L)</option>
            <option value="bt">Bradley–Terry</option>
          </select>
        </label></Hinted>
        <HintExplainer id="prk-aggregation" />
        <Hinted id="prk-tau"><label className="text-[11px] text-muted-foreground flex items-center gap-1">τ
          <Input type="number" step="0.05" min={0} max={1} value={cfg.tau} onChange={(e) => patch({ tau: Math.max(0, Math.min(1, +e.target.value || 0)) })} className="h-7 w-16 shrink-0 px-1.5 text-xs" data-testid="prk-tau" />
        </label></Hinted>
        <Hinted id="prk-confmin"><label className="text-[11px] text-muted-foreground flex items-center gap-1">conf≥
          <Input type="number" step="0.05" min={0} max={1} value={cfg.confMin} onChange={(e) => patch({ confMin: Math.max(0, Math.min(1, +e.target.value || 0)) })} className="h-7 w-16 shrink-0 px-1.5 text-xs" data-testid="prk-confmin" />
        </label></Hinted>
        <Hinted id="prk-minbars"><label className="text-[11px] text-muted-foreground flex items-center gap-1">min bars
          <Input type="number" step="21" min={30} value={cfg.minBars} onChange={(e) => patch({ minBars: Math.max(30, +e.target.value || 126) })} className="h-7 w-16 shrink-0 px-1.5 text-xs" data-testid="prk-minbars" />
        </label></Hinted>
        {busy ? (
          <Hinted id="prk-cancel"><Button size="sm" variant="destructive" className="h-7 px-2 text-xs gap-1" onClick={cancel} data-testid="prk-cancel"><Square className="w-3 h-3" /> Cancel {progress ? `(${progress.phase === "load" ? "loading" : "scoring"} ${progress.done}/${progress.total})` : ""}</Button></Hinted>
        ) : (
          <Hinted id="prk-run"><Button size="sm" className="h-7 px-3 text-xs gap-1" onClick={() => void run()} disabled={!canRun} data-testid="prk-run"><Play className="w-3 h-3" /> Run</Button></Hinted>
        )}
        <div className="ml-auto flex items-center gap-1">
          <Hinted id="prk-export"><Button size="sm" variant="outline" className="h-7 px-2 text-xs gap-1" onClick={exportCsv} disabled={!result} data-testid="prk-export"><Download className="w-3 h-3" />CSV</Button></Hinted>
          <AlertMeButton
            screenId="pair-rank"
            route="/pair-rank"
            presetKey="reit-viz:pair-rank:presets"
            defaultName={`Pair Rank · ${presetLabel} · ${legs.length} names`}
            getSpec={() => {
              if (!canRun) return { error: within ? `No ${pairingLevelLabel} group has enough names.` : "Need at least 3 legs in scope." };
              const runCfg = { aggregation: cfg.aggregation, tau: cfg.tau, confMin: effConfMin, freq: effFreq, basis: cfg.basis, basisMode: effBasisMode, minBars: cfg.minBars, combine: combineCfg, ...(effLadder ? { ladder: effLadder } : {}), ...(cfg.partial ? { partial: true } : {}) };
              const judgeLabel = effLadder ? `${ladderLabel(effLadder)} ${effLadder.rule} ladder${ladderPresetLabel(effLadder) ? ` (${ladderPresetLabel(effLadder)})` : ""} on ${presetLabel}` : presetLabel;
              if (within && scope.partition) {
                // Groups resolved now (like legs), so the nightly run never depends on live classification data.
                const groups = scope.partition.groups.map((g) => ({ label: g.label, legs: g.idx.map((i) => legs[i]) }));
                const edge = 5;
                return {
                  spec: { legs, specs: activeSpecs, presetLabel, edge, cfg: runCfg, pairing, groups },
                  summary: `Every night: re-rank these ${legs.length} names within their ${groupCount} ${pairingLevelLabel} ${groupCount === 1 ? "group" : "groups"} with ${judgeLabel} and report names that enter the top or bottom of their group (up to ${edge} a side, ⌊n/3⌋ for small groups).`,
                };
              }
              const edge = Math.min(5, Math.floor(legs.length / 3));
              return {
                spec: { legs, specs: activeSpecs, presetLabel, edge, cfg: runCfg },
                summary: `Every night: re-rank these ${legs.length} names with ${judgeLabel} and report names that enter the top ${edge} or bottom ${edge}.`,
              };
            }}
            getConfig={() => ({ cfg, legEdits, colFilters: cf.filters, callsColFilters: cfCalls.filters })}
            testIdPrefix="prk-alert"
          />
          <PagePresets
            storageKey="reit-viz:pair-rank:presets"
            label="Presets"
            testIdPrefix="prk-presets"
            capture={() => ({ cfg, legEdits, colFilters: cf.filters, callsColFilters: cfCalls.filters })}
            apply={(c: any) => { if (c?.cfg) setCfg({ ...DEFAULT_CFG, ...c.cfg }); if (c?.legEdits) setLegEdits({ extras: c.legEdits.extras ?? [], removed: c.legEdits.removed ?? [] }); if (c?.colFilters !== undefined) cf.setAll(c.colFilters); if (c?.callsColFilters !== undefined) cfCalls.setAll(c.callsColFilters); }}
            universe={() => legsAll}
            pin={universePin}
          />
        </div>
      </div>

      {/* Class filter chips */}
      <div className="flex-shrink-0 px-3 py-1 border-b border-border bg-card/30" data-testid="prk-scope">
        {global ? <GroupScopeControl scope={group} pairs={!within} dailySessions={cfg.mode === "single" && cfg.freq === "daily"} /> : <SourceToggle scope={group} />}
      </div>
      {!global && <ClassFilterRow filters={classFilters} onChange={setClassFilters} options={classOptions} testIdPrefix="prk" />}
      {universePin.state && (
        <div className="flex-shrink-0 px-3 py-1 border-b border-border">
          <UniversePinBanner pin={universePin} liveTickers={liveLegsAll} testIdPrefix="prk-pin" />
        </div>
      )}

      {/* Judge editor */}
      {showJudgeEditor && (
        <div className="px-3 py-2 border-b border-border bg-card/40 text-xs space-y-1.5 flex-shrink-0" data-testid="prk-judge-editor">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="font-semibold">{presetLabel}</span>
            {preset && <span className="text-muted-foreground">{preset.question}</span>}
            <Hinted id="prk-combine"><label className="flex items-center gap-1 text-[11px] text-muted-foreground">combine
              <select value={combineCfg.rule} onChange={(e) => patch({ combine: { ...combineCfg, rule: e.target.value as CombineCfg["rule"] } })} className="h-6 bg-background border border-border rounded px-1 text-[11px]" data-testid="prk-combine">
                {COMBINE_RULES.map((r) => <option key={r.value} value={r.value} title={r.hint}>{r.label}</option>)}
              </select>
            </label></Hinted>
            <HintExplainer id="prk-combine" />
            <Hinted id="prk-combine-minagree"><label className="flex items-center gap-1 text-[11px] text-muted-foreground">min agree
              <Input type="number" step="0.1" min={0} max={1} value={combineCfg.minAgree} onChange={(e) => patch({ combine: { ...combineCfg, minAgree: Math.max(0, Math.min(1, +e.target.value || 0)) } })} className="h-6 w-14 text-[11px]" data-testid="prk-combine-minagree" />
            </label></Hinted>
            <Hinted id="prk-combine-votetau"><label className="flex items-center gap-1 text-[11px] text-muted-foreground">vote τ
              <Input type="number" step="0.05" min={0} max={1} value={combineCfg.voteTau} onChange={(e) => patch({ combine: { ...combineCfg, voteTau: Math.max(0, Math.min(1, +e.target.value || 0)) } })} className="h-6 w-14 text-[11px]" data-testid="prk-combine-votetau" />
            </label></Hinted>
            <div className="h-4 w-px bg-border mx-1" />
            <Hinted id="prk-comp-select"><label className="flex items-center gap-1 text-[11px] text-muted-foreground">composites
              <select value="" onChange={(e) => { const c = composites.find((x) => x.id === e.target.value); if (c) loadComposite(c); }} className="h-6 bg-background border border-border rounded px-1 text-[11px] max-w-[160px]" data-testid="prk-comp-select">
                <option value="">— load —</option>
                {composites.map((c) => <option key={c.id} value={c.id}>{c.name} ({c.specs.length})</option>)}
              </select>
            </label></Hinted>
            <Hinted id="prk-comp-name"><Input value={compName} onChange={(e) => setCompName(e.target.value)} placeholder="name…" className="h-6 w-28 text-[11px]" data-testid="prk-comp-name" /></Hinted>
            <Hinted id="prk-comp-save"><Button size="sm" variant="outline" className="h-6 px-2 text-[11px]" onClick={saveComposite} disabled={!compName.trim()} data-testid="prk-comp-save">Save</Button></Hinted>
            {composites.some((c) => c.name === compName.trim()) && (
              <Hinted id="prk-comp-delete"><Button size="sm" variant="outline" className="h-6 px-2 text-[11px] text-destructive" onClick={deleteComposite} data-testid="prk-comp-delete">Delete</Button></Hinted>
            )}
            <div className="h-4 w-px bg-border mx-1" />
            <Hinted id="prk-selfcheck"><Button size="sm" variant="outline" className="h-6 px-2 text-[11px]" onClick={runSelfCheck} data-testid="prk-selfcheck">Self-check</Button></Hinted>
            {selfCheck && (
              <span className={`text-[11px] ${selfCheck.maxS < 1e-9 && selfCheck.maxConf < 1e-9 ? "text-emerald-400" : "text-rose-400"}`} data-testid="prk-selfcheck-result"
                title={selfCheck.byMember.map((m) => `${m.id}: ${m.maxS.toExponential(1)}`).join("\n")}>
                antisymmetry: max |s(x)+s(−x)| {selfCheck.maxS.toExponential(1)} · conf Δ {selfCheck.maxConf.toExponential(1)} over {selfCheck.trials} mirrored series
                {selfCheck.maxS < 1e-9 && selfCheck.maxConf < 1e-9 ? " ✓" : ` — worst: ${selfCheck.byMember.slice().sort((a, b) => b.maxS - a.maxS)[0]?.id}`}
              </span>
            )}
            {cfg.presetId !== "custom" && <span className="text-[10px] text-muted-foreground">(editing any row makes this a Custom composite)</span>}
            <Hinted id="prk-judge-build"><Button size="sm" variant="outline" className="h-6 px-2 text-[11px] ml-auto" onClick={() => openBuilder(null)} data-testid="prk-judge-build"><Plus className="w-3 h-3 mr-1" />Build custom judge…</Button></Hinted>
            <Hinted id="prk-judge-starter"><select value="" onChange={(e) => {
              const v = e.target.value; if (!v) return;
              const st = STARTER_JUDGES.find((x) => `st:${x.id}` === v); if (st) { addPipeSpec({ ...st.pipe, name: st.label }, st.sign); return; }
              const lb = judgeLib.find((x) => `lb:${x.id}` === v); if (lb) addPipeSpec({ ...lb.pipe, name: lb.name }, lb.sign);
            }} className="h-6 bg-background border border-border rounded px-1 text-[11px] max-w-[190px]" data-testid="prk-judge-starter">
              <option value="">+ starter / my judges…</option>
              <optgroup label="Starter judges">{STARTER_JUDGES.map((x) => <option key={x.id} value={`st:${x.id}`} title={x.note}>{x.label}</option>)}</optgroup>
              {judgeLib.length > 0 && <optgroup label="My judges">{judgeLib.map((x) => <option key={x.id} value={`lb:${x.id}`}>{x.name}</option>)}</optgroup>}
            </select></Hinted>
            <Hinted id="prk-judge-add"><select value="" onChange={(e) => { if (e.target.value) addSpec(e.target.value); }} className="h-6 bg-background border border-border rounded px-1 text-[11px]" data-testid="prk-judge-add">
              <option value="">+ add judge…</option>
              {(["trend", "reversion", "breakout", "oscillator", "value", "estimates", "event", "regime"] as const).map((fam) => (
                <optgroup key={fam} label={JUDGE_FAMILY_LABELS[fam]}>{JUDGES.filter((j) => j.family === fam).map((j) => <option key={j.id} value={j.id}>{j.label}{j.defaultSeries ? ` (on ${judgeSeriesKey(j.defaultSeries)})` : ""}</option>)}</optgroup>
              ))}
              <optgroup label="Screener catalog (on the ratio)">{catalogJudgeCandidates().map((s) => <option key={s.id} value={CATALOG_JUDGE_PREFIX + s.id}>{s.label}</option>)}</optgroup>
            </select></Hinted>
          </div>
          <table className="text-[11px]">
            <thead className="text-muted-foreground"><tr>
              <th className="text-left pr-3">Judge</th>
              <th className="text-left pr-3"><Hinted id="prk-jcol-reads" hint={{ does: "What the judge reads and the rule that turns it into a vote (input → rule)." }} span><span>What it measures</span></Hinted></th>
              <th className="text-left pr-3"><Hinted id="prk-jcol-series" hint={{ does: "The pair series this judge scores: the run's basis, or its own metric (ratio A/B or spread A−B).", read: "So one composite can mix price momentum with a valuation ratio and a growth spread." }} span><span>Series</span></Hinted></th>
              <th className="pr-3"><Hinted id="prk-jcol-weight" hint={{ does: "The judge's weight in the composite (0 = off). Gates have no weight: they pick which voters they scale." }} span><span>Weight</span></Hinted></th>
              <th className="pr-3"><Hinted id="prk-jcol-sign" hint={{ does: "+ ride = a high reading prefers leg A; − fade = flipped, a high reading prefers leg B.", read: "Veto: if this voter opposes the verdict's sign by at least vote τ, the pair goes neutral." }} span><span>Ride / fade</span></Hinted></th>
              <th className="text-left pr-3">Params</th><th />
            </tr></thead>
            <tbody>
              {activeSpecs.map((sp, k) => {
                const def = getJudge(sp.id, allJudgeDefs.reduce((acc, d) => { acc[d.id] = d; return acc; }, {} as Record<string, any>));
                const params = { ...(def?.defaults ?? {}), ...(sp.params ?? {}) };
                const pipeDef = sp.pipe ? (def as PipeJudgeDef | undefined) : undefined;
                const catSig = catalogSignalOf(sp.id);
                return (
                  <tr key={k} className="border-t border-border/40" data-testid={`prk-judge-row-${k}`}>
                    <td className="pr-3 py-0.5 font-medium">{def?.label ?? sp.id}{pipeDef && <span className={`ml-1 text-[9px] px-1 rounded border ${pipeDef.parity.lean === "strength" && pipeDef.pipe.use === "vote" ? "border-amber-500/60 text-amber-400" : "border-border text-muted-foreground"}`} data-testid={`prk-judge-lean-${k}`} title={pipeDef.parity.lean === "directional" ? "Directional: flips with the pair" : pipeDef.parity.lean === "strength" ? "Strength-only: reads the same for A/B and B/A — as a voter it can't pick a leg" : "Partly directional: only the part that flips with the pair is kept"}>{pipeDef.parity.lean === "directional" ? "dir" : pipeDef.parity.lean === "strength" ? "strength" : "mixed"}</span>}</td>
                    <td className="pr-3 text-muted-foreground max-w-[380px]">{pipeDef ? `Custom: ${sourceLabel(pipeDef.pipe, basisLabel)} → ${pipeDef.pipe.use === "gate" ? `gate when ${pipeDef.pipe.strength?.when} ${pipeDef.pipe.strength?.at}` : pipeDef.pipe.use === "direction" ? `strength (${pipeDef.pipe.strength?.when} ${pipeDef.pipe.strength?.at}) × direction` : `${pipeDef.pipe.rule.kind} rule`}` : (def?.describe ?? "")}</td>
                    <td className="pr-3">
                      {pipeDef ? <span className="text-muted-foreground text-[10px]" data-testid={`prk-judge-source-${k}`}>{sourceLabel(pipeDef.pipe, basisLabel)}</span> : (
                      <div className="flex items-center gap-1">
                        <MetricPicker
                          value={sp.series?.metric ?? ""}
                          onChange={(m) => updateSpec(k, { series: { metric: m, mode: sp.series?.mode ?? (isPercentMetric(m) ? "spread" : "ratio") } })}
                          labelOf={(m) => (m ? (BASIS_LABELS[m] ?? m) : "run basis")}
                          testId={`prk-judge-series-${k}`}
                          triggerClassName="h-6 text-[11px] max-w-[170px]"
                        />
                        {sp.series && (
                          <>
                            <Hinted id="prk-judge-series-mode"><select value={sp.series.mode} onChange={(e) => updateSpec(k, { series: { ...sp.series!, mode: e.target.value as BasisMode } })} className="h-6 bg-background border border-border rounded px-1 text-[11px]" data-testid={`prk-judge-series-mode-${k}`}>
                              <option value="ratio">A/B</option>
                              <option value="spread">A−B</option>
                            </select></Hinted>
                            <Hinted id="prk-judge-series-clear"><button onClick={() => updateSpec(k, { series: undefined })} className="text-muted-foreground hover:text-foreground" data-testid={`prk-judge-series-clear-${k}`}><X className="w-3 h-3" /></button></Hinted>
                          </>
                        )}
                      </div>
                      )}
                    </td>
                    {def?.kind === "gate" ? (
                      <>
                        <td className="pr-3 text-muted-foreground text-[10px]" title="A gate never votes — it scales the confidence of the voters it targets">gate</td>
                        <td className="pr-3">
                          <Hinted id="prk-judge-gateto"><select value={sp.gateTo ?? def.defaultGateTo ?? "all"} onChange={(e) => updateSpec(k, { gateTo: e.target.value as GateTarget })} className="h-6 bg-background border border-border rounded px-1 text-[11px]" data-testid={`prk-judge-gateto-${k}`}>
                            {GATE_TARGETS.map((t) => <option key={t} value={t}>{t === "all" ? "→ all voters" : `→ ${JUDGE_FAMILY_LABELS[t]}`}</option>)}
                          </select></Hinted>
                        </td>
                      </>
                    ) : (
                      <>
                        <td className="pr-3"><Input type="number" step="0.25" min={0} value={sp.weight} onChange={(e) => updateSpec(k, { weight: Math.max(0, +e.target.value || 0) })} className="h-6 w-16 text-[11px]" /></td>
                        <td className="pr-3">
                          <Hinted id="prk-judge-sign"><button onClick={() => updateSpec(k, { sign: sp.sign === 1 ? -1 : 1 })} className={`h-6 px-2 rounded border border-border ${sp.sign === 1 ? "text-emerald-400" : "text-rose-400"}`} data-testid={`prk-judge-sign-${k}`}>{sp.sign === 1 ? "+ ride" : "− fade"}</button></Hinted>
                          <Hinted id="prk-judge-veto"><label className="ml-1 inline-flex items-center gap-0.5 text-[10px] text-muted-foreground cursor-pointer">
                            <input type="checkbox" checked={!!sp.veto} onChange={(e) => updateSpec(k, { veto: e.target.checked || undefined })} data-testid={`prk-judge-veto-${k}`} /> veto
                          </label></Hinted>
                        </td>
                      </>
                    )}
                    <td className="pr-3">
                      <div className="flex gap-1 flex-wrap">
                        {pipeDef && <Hinted id="prk-judge-edit"><Button size="sm" variant="outline" className="h-6 px-2 text-[11px]" onClick={() => openBuilder(k)} data-testid={`prk-judge-edit-${k}`}>Edit in builder…</Button></Hinted>}
                        {catSig && catSig.paramPresets.length > 1 && (
                          <Hinted id="prk-judge-preset"><select value="" onChange={(e) => { if (e.target.value !== "") updateSpec(k, { params: { ...(sp.params ?? {}), ...catalogPresetParams(catSig, +e.target.value) } }); }} className="h-6 bg-background border border-border rounded px-1 text-[11px]" data-testid={`prk-judge-preset-${k}`}>
                            <option value="">preset…</option>
                            {catSig.paramPresets.map((pr, i) => <option key={pr.id} value={i}>{pr.label}</option>)}
                          </select></Hinted>
                        )}
                        {Object.keys(def?.defaults ?? {}).map((pk) => (
                          <label key={pk} className="flex items-center gap-0.5 text-muted-foreground">{pk}
                            <Input type="number" step="any" value={params[pk]} onChange={(e) => updateSpec(k, { params: { ...(sp.params ?? {}), [pk]: +e.target.value } })} className="h-6 w-16 text-[11px]" />
                          </label>
                        ))}
                      </div>
                    </td>
                    <td><button onClick={() => removeSpec(k)} className="text-muted-foreground hover:text-destructive" title="Remove"><Trash2 className="w-3 h-3" /></button></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      <JudgeBuilder
        open={builderOpen}
        initial={builderInitial}
        editing={!!builderEdit}
        basis={cfg.basis}
        basisLabel={basisLabel}
        legs={legs}
        defaultPair={builderPair}
        loadPreview={loadBuilderPreview}
        library={judgeLib}
        onSaveLibrary={saveLibJudge}
        onDeleteLibrary={deleteLibJudge}
        onSave={(pipe, sign) => { addPipeSpec(pipe, sign, builderEdit?.k ?? null); setBuilderOpen(false); setBuilderEdit(null); setBuilderSeed(null); }}
        onClose={() => { setBuilderOpen(false); setBuilderEdit(null); setBuilderSeed(null); }}
        metricLabel={(m) => BASIS_LABELS[m] ?? m}
      />

      {/* Status line */}
      {(note || stale || result) && (
        <div className="flex items-center gap-3 px-3 py-1 border-b border-border text-[11px] flex-wrap flex-shrink-0">
          {result && derived && (
            <>
              <span className="text-muted-foreground" data-testid="prk-run-meta">
                <b className="text-foreground">{result.presetLabel}</b>{result.combine && (result.combine.rule !== "mean" || result.combine.minAgree > 0) ? <span data-testid="prk-run-combine"> · {COMBINE_RULES.find((r) => r.value === result.combine!.rule)?.label ?? result.combine.rule}{result.combine.minAgree > 0 ? ` · agree ≥ ${Math.round(result.combine.minAgree * 100)}%` : ""}</span> : null} · {result.ladder ? <span data-testid="prk-run-ladder" title={`Top-down ladder (${LADDER_RULES.find((r) => r.value === result.ladder!.rule)?.label ?? result.ladder.rule}): the highest timeframe decides, lower rungs confirm`}>{ladderLabel(result.ladder)} {result.ladder.rule}{ladderPresetLabel(result.ladder) ? ` (${ladderPresetLabel(result.ladder)})` : ""}</span> : (FREQ_LABEL[result.freq] ?? "D")}{result.partial ? " (forming bar)" : ""} · {result.basis === "close" ? "price" : result.basis}{result.basisMode === "spread" ? " (spread A−B)" : ""} · {result.n} names{result.groups ? <> in <b className="text-foreground">{result.groups.length}</b> {tax.label((result.pairing as { level: string }).level)} group{result.groups.length === 1 ? "" : "s"} / {groupPairCount(result.groups).toLocaleString()} pairs</> : <> / {pairCount(result.n).toLocaleString()} pairs</>} · data to {fmtAxisKey(result.lastDate, tv)} · ran {formatMoment(result.ranAt, tv)} in {(result.ms / 1000).toFixed(1)}s
              </span>
              <Hinted id="prk-consistency"><span className={derived.census.consistency >= 0.9 ? "text-emerald-400" : derived.census.consistency >= 0.75 ? "text-amber-400" : "text-rose-400"} data-testid="prk-consistency">
                consistency <b>{(derived.census.consistency * 100).toFixed(1)}%</b> ({derived.census.cyclic.toLocaleString()} cyclic / {derived.census.decided.toLocaleString()} decided triangles)
              </span></Hinted>
              <span className="text-muted-foreground">{derived.decidedPairs.toLocaleString()} decided · {derived.neutralPairs.toLocaleString()} neutral pairs · {derived.conflicts.length} overruled · {overrides.length} override{overrides.length === 1 ? "" : "s"}</span>
              {compareSnap && <span className="text-muted-foreground">Δ vs {compareSnap.date}</span>}
            </>
          )}
          {stale && <span className="text-amber-400 flex items-center gap-1" data-testid="prk-stale"><AlertTriangle className="w-3 h-3" /> scope or judge changed since this run — Run again to refresh</span>}
          {note && <span className="text-amber-300" data-testid="prk-note">{note}</span>}
        </div>
      )}

      {/* Tabs */}
      <div className="flex items-center gap-1 px-3 py-1 border-b border-border flex-shrink-0">
        {([["rank", "Ranking"], ["ratios", "Ratios"], ["matrix", "Pair Matrix"], ["logic", "Logic Check"], ["calls", "Pair Book"], ["validate", "Validate"], ["setups", "Setups"]] as [Tab, string][]).map(([t, label]) => (
          <Hinted key={t} id={`prk-tab-${t}`}><button onClick={() => setTab(t)} data-testid={`prk-tab-${t}`}
            className={`px-2.5 h-6 rounded text-xs ${tab === t ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-muted"}`}>
            {label}{t === "logic" && derived && derived.census.cyclic > 0 ? ` (${derived.census.cyclic})` : ""}
          </button></Hinted>
        ))}
        {tab === "rank" && (
          <div className="ml-auto flex items-center gap-2 text-[11px] text-muted-foreground">
            {judgeRanks && (
              <Hinted id="prk-judge-ranks"><label className="flex items-center gap-1 cursor-pointer">
                <input type="checkbox" checked={!!cfg.showJudgeRanks} onChange={(e) => patch({ showJudgeRanks: e.target.checked })} data-testid="prk-judge-ranks" /> judge ranks ({judgeRanks.labels.length})
              </label></Hinted>
            )}
            {result && !result.groups && (
              <Hinted id="prk-rankcols"><label className="flex items-center gap-1">rank cols by
                <select value={rankColsLevel ?? "none"} onChange={(e) => patch({ rankColsLevel: e.target.value as GroupLevel })} className="h-6 bg-background border border-border rounded px-1 text-[11px]" data-testid="prk-rankcols">
                  {visibleLevelsOf(GROUP_LEVELS, "value").map((g) => <option key={g.value} value={g.value}>{g.value === "none" ? "— none —" : g.label}</option>)}
                </select>
              </label></Hinted>
            )}
            {result?.groups && (
              <div className="inline-flex rounded border border-border overflow-hidden h-6" data-testid="prk-rank-view">
                {([["group", "By group"], ["pooled", "Pooled"]] as Array<["group" | "pooled", string]>).map(([v, label]) => (
                  <Hinted key={v} id={`prk-rank-view-${v}`}><button onClick={() => patch({ rankView: v })} data-testid={`prk-rank-view-${v}`}
                    className={`px-2 text-[11px] ${v === "pooled" ? "border-l border-border" : ""} ${cfg.rankView === v ? "bg-primary text-primary-foreground" : "bg-card hover:bg-muted text-muted-foreground"}`}>{label}</button></Hinted>
                ))}
              </div>
            )}
            group by
            <Hinted id="prk-groupby" hint={result?.groups ? { does: "Grouped by the pairing level — names were only ranked within their group, so this is locked." } : undefined} span={!!result?.groups}><select value={result?.groups ? (result.pairing as { level: string }).level : cfg.groupBy} onChange={(e) => patch({ groupBy: e.target.value as GroupLevel })} disabled={!!result?.groups}
              className="h-6 bg-background border border-border rounded px-1 text-[11px] disabled:opacity-60" data-testid="prk-groupby">
              {visibleLevelsOf(GROUP_LEVELS, "value").map((g) => <option key={g.value} value={g.value}>{g.label}</option>)}
            </select></Hinted>
            {groups && groups.length > 0 && (
              <Hinted id="prk-collapse-all"><button onClick={() => grpCollapse.toggleAll(groups.map((g) => g.label))} className="h-6 px-2 rounded border border-border hover:text-foreground" data-testid="prk-collapse-all">
                {grpCollapse.allCollapsed(groups.map((g) => g.label)) ? "Expand all" : "Collapse all"}
              </button></Hinted>
            )}
            {mySnaps.length > 1 && (
              <Hinted id="prk-compare-snap"><label className="flex items-center gap-1">Δ vs
                <select value={compareId} onChange={(e) => setCompareId(e.target.value)} className="h-6 bg-background border border-border rounded px-1 text-[11px]" data-testid="prk-compare-snap">
                  <option value="">previous day</option>
                  {mySnaps.slice().reverse().map((s) => <option key={s.id} value={s.id}>{s.date}</option>)}
                </select>
              </label></Hinted>
            )}
          </div>
        )}
      </div>

      {/* Body */}
      <div className="flex-1 min-h-0 overflow-y-auto" data-testid="prk-body">
        {/* Ratios: the former /pair-ratios page on this scope — needs no run */}
        {tab === "ratios" && <PairRatiosTab legs={legsAll} priceOnly={legsAll.filter((l) => !workbookLegs.has(l)).length} />}
        {/* Setups: MA / pullback / percentile / HARSI pair model — its own worker, needs no run */}
        {tab === "setups" && <PairSetupsTab legs={legsAll} settings={setupsSettings} onSettings={setSetupsSettings} />}
        {!result && !busy && tab !== "validate" && tab !== "setups" && (
          <div className="p-6 max-w-4xl mx-auto space-y-4" data-testid="prk-empty">
            <div className="text-base font-semibold">What makes a pair “good” for you?</div>
            <div className="text-xs text-muted-foreground">Pair Rank scores every A/B chart in scope with the judge you pick, then folds {P.toLocaleString()} pair verdicts into {within ? <>one ranking per {pairingLevelLabel} group ({groupCount} {groupCount === 1 ? "group" : "groups"})</> : <>one 1..{legs.length} ranking</>} — and shows you where the pair logic doesn't add up.</div>
            <div className="grid grid-cols-2 gap-3">
              {JUDGE_PRESETS.map((p) => (
                <button key={p.id} onClick={() => choosePreset(p.id)} data-testid={`prk-card-${p.id}`}
                  className={`text-left border rounded p-3 hover:bg-card ${cfg.presetId === p.id ? "border-primary bg-card" : "border-border"}`}>
                  <div className="text-sm font-semibold">{p.label}</div>
                  <div className="text-[11px] text-muted-foreground mt-1">{p.question}</div>
                  <div className="text-[10px] text-muted-foreground mt-1">{p.specs.map((s) => getJudge(s.id)?.label).filter(Boolean).join(" · ")}</div>
                </button>
              ))}
              <button onClick={() => choosePreset("custom")} className={`text-left border rounded p-3 hover:bg-card ${cfg.presetId === "custom" ? "border-primary bg-card" : "border-border"}`} data-testid="prk-card-custom">
                <div className="text-sm font-semibold">Custom composite</div>
                <div className="text-[11px] text-muted-foreground mt-1">Pick any judges, set weight and sign — like Ranking → Weights. Includes the Screener catalog signals run on the ratio.</div>
              </button>
            </div>
            <Hinted id="prk-run-empty"><Button onClick={() => void run()} disabled={!canRun} className="gap-1" data-testid="prk-run-empty"><Play className="w-3.5 h-3.5" /> Run on {legs.length} legs ({P.toLocaleString()} pairs{within ? `, ${groupCount} ${groupCount === 1 ? "group" : "groups"}` : ""})</Button></Hinted>
            {!canRun && <div className="text-xs text-amber-400">{within ? `No ${pairingLevelLabel} group has enough names — pick a broader level, lower the minimum, or widen the universe.` : "Pick a basket or widen the universe — need at least 3 legs."}</div>}
          </div>
        )}
        {busy && !result && (
          <div className="flex items-center justify-center h-40 text-sm text-muted-foreground gap-2"><Loader2 className="w-4 h-4 animate-spin" /> {progress ? `${progress.phase === "load" ? "Loading legs" : "Scoring pairs"} ${progress.done}/${progress.total}` : "Starting…"}</div>
        )}

        {result && derived && matrix && tab === "rank" && (
          <>
          <ColumnFilterBar cf={cf} shown={filteredRows.length} total={rows.length} className="px-2 py-1 border-b border-border bg-card/30" />
          <TableWindow count={rankLines.count} threshold={400} testId="prk-rank-window">{(w) => (
          <table className="w-full text-xs border-collapse" data-testid="prk-rank-table">
            <thead className="sticky top-0 bg-card z-20 text-[10px] text-muted-foreground [&_th]:bg-card">
              {/* Section row (plan §1.4): names the context so the leaf headers can stay short. */}
              {(() => {
                const nGroup = pooled ? 3 : altRanks ? 3 : result.groups ? 1 : 0;
                const sec = (span: number, label: string, id: string, border = false) => span > 0 && (
                  <th key={id} colSpan={span} className={`pt-1 text-center font-semibold uppercase tracking-wide text-[9px] ${label ? "border-b border-border/60" : ""} ${border ? "border-l border-border/40" : ""}`} data-testid={`prk-rank-section-${id}`}>{label}</th>
                );
                if (!nGroup && !rungRanks && !showJR) return null;
                return (
                  <tr data-testid="prk-rank-sections">
                    {sec(5, PRK_RANK_SECTIONS.name, "name")}
                    {sec(nGroup, PRK_RANK_SECTIONS.group, "group")}
                    {sec(6, PRK_RANK_SECTIONS.tournament, "tournament")}
                    {sec(2, PRK_RANK_SECTIONS.seasonal, "seasonal")}
                    {sec(1, PRK_RANK_SECTIONS.ownChart, "own")}
                    {sec(rungRanks ? rungRanks.R + 1 : 0, PRK_RANK_SECTIONS.rungs, "rungs", true)}
                    {sec(showJR ? judgeRanks!.labels.length : 0, PRK_RANK_SECTIONS.judges, "judges", true)}
                    {sec(3, PRK_RANK_SECTIONS.pairs, "pairs")}
                  </tr>
                );
              })()}
              <tr className="border-b border-border align-bottom">
                {(() => {
                  // Catalog-driven header (lib/pairRankColumns): label + hover definition + filter.
                  const H = (k: string, opts: { col?: string; align?: "left" | "right"; filter?: boolean } = {}) => {
                    const c = colOf(PRK_RANK, k, rankCtx); const col = opts.col ?? k;
                    return <SortHeader label={<span className="inline-block whitespace-normal leading-tight max-w-[7.5rem]">{c.label}</span>} columnKey={col} sort={sort} align={opts.align ?? "right"} hint={c.hint} hintId={`prk-col-${k}`}
                      filter={opts.filter === false ? undefined : <ColumnFilterButton cf={cf} columnKey={col} rows={rows} />} />;
                  };
                  return (<>
                <th className="w-8 py-1 pr-1">{H("rank", { filter: false })}</th>
                <th className="w-10 py-1 pr-1">{H("delta")}</th>
                <th className="w-6" />
                <th className="text-left py-1">{H("ticker", { align: "left" })}</th>
                <th className="text-left py-1">{H("name", { align: "left" })}</th>
                {pooled && <th className="text-left py-1 pl-2">{H("group", { align: "left" })}</th>}
                {pooled && <th className="text-right py-1 pr-2">{H("inGroup")}</th>}
                {pooled && <th className="text-right py-1 pr-2">{H("pct")}</th>}
                {altRanks && <th className="text-left py-1 pl-2">{H("altGroup", { align: "left" })}</th>}
                {altRanks && <th className="text-right py-1 pr-2">{H("altInGroup", { col: "inGroup" })}</th>}
                {(altRanks || (result.groups && !pooled)) && <th className="text-right py-1 pr-2">{H("pooled")}</th>}
                <th className="text-right py-1 pr-2">{H("score")}</th>
                <th className="text-right py-1 pr-2">{H("wins")}</th>
                <th className="text-right py-1 pr-2">{H("losses")}</th>
                <th className="text-right py-1 pr-2">{H("neutral")}</th>
                <th className="text-right py-1 pr-2">{H("margin")}</th>
                <th className="text-right py-1 pr-2">{H("agree")}</th>
                <th className="text-right py-1 pr-2" data-testid="prk-course-head"><SortHeader label={<span className="inline-block whitespace-normal leading-tight max-w-[7.5rem]">{COURSE_HEADER}</span>} columnKey="course" sort={sort} align="right" hint={PRK_COURSE_HINT} filter={<ColumnFilterButton cf={cf} columnKey="course" rows={rows} />} /></th>
                <th className="text-right py-1 pr-2"><SortHeader label={<span className="inline-block whitespace-normal leading-tight max-w-[7.5rem]">{REST_HEADER}</span>} columnKey="rest" sort={sort} align="right" hint={restHint()} filter={<ColumnFilterButton cf={cf} columnKey="rest" rows={rows} />} /></th>
                {/* Chart says: header + hover from the catalog (lib/directionColumns text). */}
                <th className="text-left py-1 pr-2" data-testid="prk-sort-chart">{H("chart", { align: "left" })}</th>
                {rungRanks && rungRanks.freqs.map((f, k) => {
                  const c = prkRungCol(f, k === 0);
                  return (
                    <th key={`rung${k}`} className="text-right py-1 pr-2 border-l border-border/40" data-testid={`prk-rung-head-${f}`}>
                      <SortHeader label={<span className="inline-block whitespace-normal leading-tight max-w-[5rem]">{c.label}</span>} columnKey={`rung${k}`} sort={sort} align="right" hint={c.hint} hintId={`prk-col-rung-${f}`} />
                    </th>
                  );
                })}
                {rungRanks && (
                  <th className="text-right py-1 pr-2 border-l border-border/40" data-testid="prk-align-head">
                    <span className="inline-flex items-center gap-1 justify-end">
                      {H("align")}
                      <HintExplainer id="prk-align-head" side="left" />
                    </span>
                  </th>
                )}
                {showJR && judgeRanks!.labels.map((l, k) => {
                  const c = prkJudgeCol(l, pooled ? "pooled" : result.groups ? "within-group" : "");
                  return (
                    <th key={k} className="text-right py-1 pr-2 border-l border-border/40" data-testid={`prk-jr-head-${k}`}>
                      <SortHeader label={<span className="inline-block whitespace-normal leading-tight max-w-[7.5rem]">{c.label}</span>} columnKey={`j${k}`} sort={sort} align="right" hint={c.hint} hintId={`prk-col-judge-${k}`} />
                    </th>
                  );
                })}
                <th className="text-left py-1 pl-2">{H("best", { align: "left" })}</th>
                <th className="text-left py-1 pl-2">{H("worst", { align: "left" })}</th>
                  </>);
                })()}
                <th className="w-6" />
              </tr>
            </thead>
            <tbody>
              <SpacerRow height={w.padTop} colSpan={17 + extraCols} />
              {(groups ?? [{ label: "", members: sortedRows, best: 0, avg: 0, info: null }]).map((grp, gi) => {
                const line = rankLines.start.get(grp.label) ?? 0; // its header, or first row if none
                const first = line + (groups ? 1 : 0);
                if (line >= w.end || first + grp.members.length <= w.start) return null;
                return (
                <Fragment key={grp.label}>
                  {groups && line >= w.start && (
                    <tr className="bg-card/70 border-y border-border cursor-pointer select-none hover:bg-card" onClick={() => grpCollapse.toggle(grp.label)} data-testid="prk-group-header">
                      <td colSpan={17 + extraCols} className="px-2 py-1 text-[10px]">
                        <span className="inline-block w-3">{grpCollapse.isCollapsed(grp.label) ? "▸" : "▾"}</span>
                        <span className="font-semibold text-foreground uppercase tracking-wide">{grp.label}</span>
                        {grp.info ? (
                          <span className="ml-2 text-muted-foreground" data-testid="prk-group-info">
                            {grp.info.size} name{grp.info.size > 1 ? "s" : ""} · {grp.info.pairs.toLocaleString()} pair{grp.info.pairs === 1 ? "" : "s"} · consistency{" "}
                            <b className={grp.info.consistency >= 0.9 ? "text-emerald-400" : grp.info.consistency >= 0.75 ? "text-amber-400" : "text-rose-400"}>{(grp.info.consistency * 100).toFixed(1)}%</b>
                            {" "}({grp.info.cyclic} cyclic / {grp.info.decided} decided)
                            {grp.members.length < grp.info.size && <> · {grp.members.length} shown</>}
                            <span className="ml-3 inline-flex items-center gap-1 align-middle" onClick={(e) => e.stopPropagation()}>
                              <Hinted id="prk-send-wr-group"><button className="h-5 px-1.5 rounded border border-border text-[10px] text-muted-foreground hover:text-foreground hover:bg-muted inline-flex items-center gap-1" onClick={() => sendGroupToWeeklyRanks(grp.label)} data-testid={`prk-send-wr-group-${gi}`}><Trophy className="w-2.5 h-2.5" /> Weekly Ranks</button></Hinted>
                              <Hinted id="prk-wall-group"><button className="h-5 px-1.5 rounded border border-border text-[10px] text-muted-foreground hover:text-foreground hover:bg-muted inline-flex items-center gap-1" onClick={() => { if (!result) return; createWallFromTickers(`Pair Rank · ${result.presetLabel} · ${grp.label}`, groupOrder(grp.label)); window.location.hash = "#/walls"; }} data-testid={`prk-wall-group-${gi}`}><WallIcon className="w-2.5 h-2.5" /> Wall</button></Hinted>
                            </span>
                          </span>
                        ) : (
                          <span className="ml-2 text-muted-foreground">{grp.members.length} name{grp.members.length > 1 ? "s" : ""} · best #{grp.best} · avg #{grp.avg.toFixed(1)}</span>
                        )}
                      </td>
                    </tr>
                  )}
                  {(!groups || !grpCollapse.isCollapsed(grp.label)) && grp.members.slice(Math.max(0, w.start - first), Math.max(0, w.end - first)).map((r) => {
                    const isOpen = expanded === r.ticker;
                    const st = derived.stats[r.idx];
                    return (
                      <Fragment key={r.ticker}>
                        <tr className="border-b border-border/40 hover:bg-card/60 cursor-pointer" onClick={() => setExpanded(isOpen ? null : r.ticker)} data-testid={`prk-row-${r.ticker}`}>
                          <td className="text-right pr-1 py-1 font-mono text-muted-foreground">{r.rank}</td>
                          <td className={`text-right pr-1 font-mono ${r.delta === null ? "text-muted-foreground" : r.delta > 0 ? "text-emerald-400" : r.delta < 0 ? "text-rose-400" : "text-muted-foreground"}`} data-testid={`prk-delta-${r.ticker}`}>{r.delta === null ? (compareSnap ? "new" : "") : r.delta === 0 ? "=" : r.delta > 0 ? `▲${r.delta}` : `▼${-r.delta}`}</td>
                          <td className="text-muted-foreground">{isOpen ? <ChevronDown className="w-3 h-3" /> : <ChevronRight className="w-3 h-3" />}</td>
                          <td className="font-mono font-semibold whitespace-nowrap">{r.ticker}<OpenInChartsButton ticker={r.ticker} source="Pair Rank" testId={`prk-open-charts-${r.ticker}`} className="ml-1.5" />{result && <ValuationRowMark ticker={r.ticker} metrics={[result.basis]} />}</td>
                          <td className="text-muted-foreground truncate max-w-[220px]">{r.name}</td>
                          {pooled && <td className="pl-2 text-muted-foreground truncate max-w-[200px]" title={r.group} data-testid={`prk-pooled-group-${r.ticker}`}>{r.group}</td>}
                          {pooled && <td className="text-right pr-2 font-mono" data-testid={`prk-pooled-ingroup-${r.ticker}`}>{r.groupRank}<span className="text-muted-foreground">/{r.groupSize}</span></td>}
                          {pooled && <td className="text-right pr-2 font-mono text-muted-foreground" data-testid={`prk-pooled-pct-${r.ticker}`}>{r.pct == null ? "" : `${Math.round(r.pct * 100)}%`}</td>}
                          {altRanks && <td className="pl-2 text-muted-foreground truncate max-w-[200px]" title={r.altGroup || "no group at this level (blank value or singleton)"} data-testid={`prk-alt-group-${r.ticker}`}>{r.altGroup || "—"}</td>}
                          {altRanks && <td className="text-right pr-2 font-mono" data-testid={`prk-alt-ingroup-${r.ticker}`}>{r.groupRank == null ? "" : <>{r.groupRank}<span className="text-muted-foreground">/{r.altSize}</span></>}</td>}
                          {(altRanks || (result.groups && !pooled)) && <td className="text-right pr-2 font-mono" data-testid={`prk-alt-pooled-${r.ticker}`}>{r.pooled ?? ""}</td>}
                          <td className={`text-right pr-2 font-mono ${r.score >= 0 ? "text-emerald-400" : "text-rose-400"}`}>{fmtS(r.score)}</td>
                          <td className="text-right pr-2 font-mono text-emerald-400 dark:text-emerald-400/90">{r.wins}</td>
                          <td className="text-right pr-2 font-mono text-rose-400 dark:text-rose-400/90">{r.losses}</td>
                          <td className="text-right pr-2 font-mono text-muted-foreground">{r.neutral}</td>
                          <td className="text-right pr-2 font-mono">{fmtS(r.margin)}</td>
                          <td className={`text-right pr-2 font-mono ${r.agree == null ? "text-muted-foreground" : r.agree >= 0.9 ? "text-emerald-400" : r.agree >= 0.75 ? "text-amber-400" : "text-rose-400"}`}>{r.agree == null ? "—" : `${Math.round(r.agree * 100)}%`}</td>
                          <td className="text-right pr-2 whitespace-nowrap" data-testid={`prk-course-${r.ticker}`} title={r.course ? `Live ${r.course.bull ? "bullish" : "bearish"} window ${r.course.label} (t ${r.course.t.toFixed(2)})` : "No live seasonal window with a reading on the side this ranking favours"}>
                            {r.course ? <CourseBadge course={r.course.c} bull={r.course.bull} compact /> : <span className="text-muted-foreground dark:text-muted-foreground/85">—</span>}
                          </td>
                          <td className="text-right pr-2" data-testid={`prk-rest-${r.ticker}`}>{r.course ? <CourseRest course={r.course.c} bull={r.course.bull} /> : <span className="text-muted-foreground dark:text-muted-foreground/85">—</span>}</td>
                          <td className="text-left pr-2"><DirectionBadge cell={r.dir} testId={`prk-chart-says-${r.ticker}`} /></td>
                          {rungRanks && rungRanks.freqs.map((f, k) => {
                            const rr = (r as any)[`rung${k}`] as number | null;
                            const far = rr !== null && Math.abs(rr - r.rank) > Math.max(2, r.groupSize / 4);
                            return <td key={`rung${k}`} className={`text-right pr-2 font-mono border-l border-border/40 ${rr === null ? "text-muted-foreground" : far ? "text-amber-400" : ""}`} data-testid={`prk-rung-${f}-${r.ticker}`}>{rr ?? ""}</td>;
                          })}
                          {rungRanks && <td className={`text-right pr-2 font-mono border-l border-border/40 ${(r as any).align == null ? "text-muted-foreground" : (r as any).align >= rungRanks.R - 0.5 ? "text-emerald-400" : (r as any).align >= rungRanks.R - 1.5 ? "" : "text-amber-400"}`} data-testid={`prk-align-${r.ticker}`}>{(r as any).align == null ? "" : `${((r as any).align as number).toFixed(1)}/${rungRanks.R}`}</td>}
                          {showJR && judgeRanks!.labels.map((_, k) => {
                            const jr = (r as any)[`j${k}`] as number | null;
                            const far = jr !== null && Math.abs(jr - r.rank) > Math.max(2, r.groupSize / 4);
                            return <td key={k} className={`text-right pr-2 font-mono border-l border-border/40 ${jr === null ? "text-muted-foreground" : far ? "text-amber-400" : ""}`} data-testid={`prk-jr-${k}-${r.ticker}`}>{jr ?? ""}</td>;
                          })}
                          <td className="pl-2 font-mono">{r.best !== null && <button className="hover:underline text-emerald-300" onClick={(e) => { e.stopPropagation(); setDetail({ a: r.ticker, b: result.legs[r.best!] }); }}>{r.ticker}/{result.legs[r.best]} <span className="text-muted-foreground">{fmtS(matrix.s[r.idx * result.n + r.best])}</span></button>}</td>
                          <td className="pl-2 font-mono">{r.worst !== null && <button className="hover:underline text-rose-300" onClick={(e) => { e.stopPropagation(); setDetail({ a: r.ticker, b: result.legs[r.worst!] }); }}>{r.ticker}/{result.legs[r.worst]} <span className="text-muted-foreground">{fmtS(matrix.s[r.idx * result.n + r.worst])}</span></button>}</td>
                          <td><button className="text-muted-foreground hover:text-destructive" title="Remove this leg from scope" onClick={(e) => { e.stopPropagation(); removeLeg(r.ticker); }}><X className="w-3 h-3" /></button></td>
                        </tr>
                        {isOpen && (
                          <tr className="bg-card/30" data-testid={`prk-row-detail-${r.ticker}`}>
                            <td colSpan={17 + extraCols} className="px-4 py-2">
                              <div className="text-[10px] text-muted-foreground mb-1">{r.ticker}'s {r.groupSize - 1} pairs{result.groups ? ` in ${r.group}` : ""}, strongest opinion first · W {r.wins} · L {r.losses} · N {r.neutral} · click a pair for its chart</div>
                              <div className="flex flex-wrap gap-1">
                                {Array.from({ length: result.n }, (_, j) => j).filter((j) => j !== r.idx && (!result.groups || derived.groupOfIdx[j] === derived.groupOfIdx[r.idx]))
                                  .map((j) => ({ j, s: matrix.s[r.idx * result.n + j], conf: matrix.conf[r.idx * result.n + j] }))
                                  .sort((a, b) => Math.abs(b.s) - Math.abs(a.s))
                                  .map(({ j, s, conf }) => {
                                    const decided = conf >= effConfMin && Math.abs(s) >= cfg.tau;
                                    const agrees = !decided || (s > 0) === (derived.rank[r.idx] < derived.rank[j]);
                                    return (
                                      <button key={j} onClick={() => setDetail({ a: r.ticker, b: result.legs[j] })}
                                        className={`px-1.5 py-0.5 rounded border text-[10px] font-mono ${!decided ? "border-border/40 text-muted-foreground" : s > 0 ? "border-emerald-500/40 text-emerald-300" : "border-rose-500/40 text-rose-300"} ${!agrees ? "ring-1 ring-amber-400/70" : ""}`}
                                        title={`${r.ticker} ▸ ${result.legs[j]}: s ${fmtS(s)} · conf ${Math.round(conf * 100)}%${!agrees ? " · overruled by the order" : ""}`}>
                                        {result.legs[j]} {fmtS(s)}
                                      </button>
                                    );
                                  })}
                              </div>
                            </td>
                          </tr>
                        )}
                      </Fragment>
                    );
                  })}
                </Fragment>
                );
              })}
              <SpacerRow height={w.padBottom} colSpan={17 + extraCols} />
            </tbody>
          </table>
          )}</TableWindow>
          </>
        )}

        {result && derived && matrix && tab === "matrix" && (
          <div className="p-3 space-y-2">
            <div className="text-[11px] text-muted-foreground">Rows and columns in rank order{result.groups ? ` — one block per ${tax.label((result.pairing as { level: string }).level)} group; cells outside the blocks were not scored` : ""}. Green = row beats column, red = column beats row, grey = neutral, amber outline = override. A perfectly transitive judge is a clean green upper triangle; every red cell above the diagonal is a pair the order overrules. Click a cell for the pair chart.</div>
            {result.n > MATRIX_TABLE_LEGS ? (
              <CanvasMatrix
                size={result.n}
                colorAt={matrixColorAt}
                textAt={(i, j) => {
                  const a = derived.order[i], b = derived.order[j], k = a * matrix.n + b;
                  return i === j ? result.legs[a] : `${result.legs[a]} vs ${result.legs[b]}: verdict ${fmtS(matrix.s[k])}, confidence ${(matrix.conf[k] * 100).toFixed(0)}%`;
                }}
                onCell={(i, j) => setDetail({ a: result.legs[derived.order[i]], b: result.legs[derived.order[j]] })}
                focus={null}
                testId="prk-matrix-canvas"
              />
            ) : (
            <PairRankMatrix m={matrix} order={derived.order} legs={result.legs} tau={cfg.tau} confMin={effConfMin}
              blocks={result.groups ? result.groups.map((g) => g.idx.length) : undefined}
              overrideKeys={new Set(overrides.flatMap((o) => { const i = result.legs.indexOf(o.a), j = result.legs.indexOf(o.b); return [`${i}:${j}`, `${j}:${i}`]; }))}
              onCell={(i, j) => setDetail({ a: result.legs[i], b: result.legs[j] })} />
            )}
          </div>
        )}

        {result && derived && matrix && tab === "logic" && (
          <div className="flex flex-col min-h-full">
            {censusProgress !== null && (
              <div className="mx-3 mt-3 px-2 py-1 border border-border/60 rounded text-[11px] text-muted-foreground" data-testid="prk-census-progress">
                Counting cyclic triangles across {matrix.n.toLocaleString()} legs: {Math.round(censusProgress * 100)}%. The counts below fill in when it's done.
              </div>
            )}
            {censusError && (
              <div className="mx-3 mt-3 px-2 py-1 border border-amber-500/40 rounded text-[11px] text-amber-400" data-testid="prk-census-error">
                The triangle count couldn't finish: {censusError}. Ranks and conflicts are still right. Narrow the group to get the count.
              </div>
            )}
            {result.ladder && (
              <div className="mx-3 mt-3 px-2 py-1 border border-border/60 rounded text-[11px] text-muted-foreground" data-testid="prk-logic-ladder-note">
                Ladder verdicts ({ladderLabel(result.ladder)} {result.ladder.rule}) are non-linear even for linear judges: a lower rung can flip or mute a pair while leaving its neighbours alone, so cycles may appear here where a single-frequency run was fully transitive. That is the rule at work, not a scoring bug.
              </div>
            )}
            <div className="grid grid-cols-2 gap-3 p-3">
              {/* Cyclic triangles */}
              <div className="border border-border rounded flex flex-col min-h-0" data-testid="prk-cycles">
                <div className="px-2 py-1.5 border-b border-border text-[11px] flex items-center gap-2">
                  <b>Cyclic triangles</b>
                  <span className="text-muted-foreground">{derived.census.cyclic.toLocaleString()} of {derived.census.decided.toLocaleString()} decided · showing the {Math.min(derived.census.top.length, 300)} most confident</span>
                  {derived.census.cyclic === 0 && <span className="ml-auto text-emerald-400 flex items-center gap-1"><Check className="w-3 h-3" /> transitive</span>}
                </div>
                <div className="max-h-[320px] overflow-auto">
                  {derived.census.top.map((t: Triangle, k) => (
                    <button key={k} onClick={() => setTriSel(k)} data-testid={`prk-cycle-${k}`}
                      className={`w-full text-left px-2 py-1 text-[11px] font-mono border-b border-border/40 hover:bg-card ${triSel === k ? "bg-card" : ""}`}>
                      <span className="text-muted-foreground mr-2">{k + 1}.</span>
                      {result.legs[t.a]} ▸ {result.legs[t.b]} <span className="text-emerald-400">{fmtS(t.sab)}</span>
                      <span className="text-muted-foreground"> · </span>{result.legs[t.b]} ▸ {result.legs[t.c]} <span className="text-emerald-400">{fmtS(t.sbc)}</span>
                      <span className="text-muted-foreground"> · </span>{result.legs[t.c]} ▸ {result.legs[t.a]} <span className="text-emerald-400">{fmtS(t.sca)}</span>
                      <span className="text-muted-foreground ml-2">min |s| {t.strength.toFixed(2)}</span>
                    </button>
                  ))}
                  {derived.census.top.length === 0 && <div className="p-3 text-[11px] text-muted-foreground">No cyclic triangles at τ={cfg.tau}, conf≥{cfg.confMin}. The pair verdicts form a consistent ordering.</div>}
                </div>
              </div>
              {/* Order-vs-verdict conflicts + overrides */}
              <div className="border border-border rounded flex flex-col min-h-0" data-testid="prk-conflicts">
                <div className="px-2 py-1.5 border-b border-border text-[11px] flex items-center gap-2">
                  <b>Pairs the order overrules</b>
                  <span className="text-muted-foreground">{derived.conflicts.length} — chart says X ▸ Y but Y ranks above X</span>
                </div>
                <div className="max-h-[200px] overflow-auto">
                  {derived.conflicts.slice(0, 200).map((c, k) => (
                    <div key={k} className="flex items-center gap-2 px-2 py-0.5 text-[11px] font-mono border-b border-border/40">
                      <button className="hover:underline" onClick={() => setDetail({ a: result.legs[c.i], b: result.legs[c.j] })}>{result.legs[c.i]} ▸ {result.legs[c.j]}</button>
                      <span className="text-emerald-400">{fmtS(c.s)}</span>
                      <span className="text-muted-foreground">#{derived.rank[c.i]} vs #{derived.rank[c.j]}</span>
                      <button className="ml-auto text-[10px] text-muted-foreground hover:text-foreground flex items-center gap-1" title={`Override to ${result.legs[c.j]} ▸ ${result.legs[c.i]} (agree with the order)`} onClick={() => setOverride(result.legs[c.j], result.legs[c.i], 1)}><Repeat className="w-3 h-3" /> flip</button>
                    </div>
                  ))}
                  {derived.conflicts.length === 0 && <div className="p-3 text-[11px] text-muted-foreground">The order honours every decided pair.</div>}
                </div>
                <div className="px-2 py-1.5 border-t border-border text-[11px] flex items-center gap-2">
                  <b>Your overrides</b><span className="text-muted-foreground">{overrides.length} (scoped to this judge + universe)</span>
                  {overrides.length > 0 && <Hinted id="prk-overrides-clear"><button className="ml-auto text-muted-foreground hover:text-destructive" onClick={() => setOverridesAll((prev) => ({ ...prev, [resultKey]: [] }))} data-testid="prk-overrides-clear">clear all</button></Hinted>}
                </div>
                <div className="max-h-[100px] overflow-auto">
                  {overrides.map((o, k) => (
                    <div key={k} className="flex items-center gap-2 px-2 py-0.5 text-[11px] font-mono border-b border-border/40" data-testid={`prk-override-${k}`}>
                      <span className="text-amber-400">✎</span> {o.dir === 1 ? `${o.a} ▸ ${o.b}` : `${o.b} ▸ ${o.a}`}
                      <Hinted id="prk-override-remove"><button className="ml-auto text-muted-foreground hover:text-destructive" onClick={() => removeOverride(o.a, o.b)} data-testid={`prk-override-remove-${k}`}><X className="w-3 h-3" /></button></Hinted>
                    </div>
                  ))}
                </div>
              </div>
            </div>
            {/* Triangle inspector */}
            <div className="flex-1 min-h-[420px] flex flex-col border-t border-border">
              {triPairs ? (
                <PairRankTriangle pairs={triPairs} closes={closesRef.current} spread={detailSpread} key={`${triSel}-${closesVersion}`}
                  initialFreq={result?.freq === "weekly" || result?.freq === "monthly" ? result.freq : undefined}
                  onFlip={(top, bottom) => setOverride(bottom, top, 1)}
                  onOpenPair={(a, b) => setDetail({ a, b })} />
              ) : (
                <div className="flex-1 flex items-center justify-center text-xs text-muted-foreground p-6 text-center">
                  {derived.census.cyclic > 0 ? "Select a cyclic triangle above to pull up its three pair charts side by side." : "Nothing to inspect — the judge's verdicts are transitive on this universe."}
                </div>
              )}
            </div>
          </div>
        )}

        {tab === "validate" && (
          <div className="p-3 space-y-3" data-testid="prk-validate">
            <div className="flex items-center gap-3 flex-wrap text-[11px]">
              <span className="text-muted-foreground max-w-[720px]">
                {effLadder
                  ? <>Ladder walk-forward: at each month-end over the trailing window, every rung ({ladderLabel(effLadder)}) is re-scored as-of that date (closed W / M bars only; the H rung cut at the session boundary), combined top-down under <b>every</b> rule and also scored alone, and each ranking is checked against the next 1M / 3M realised returns. The chosen rule's row also buckets forward pair returns by how the lower rungs lined up — the direct test of trading the highest timeframe's trend. Nothing here peeks.</>
                  : <>Walk-forward: at each {freqCal(cfg.freq).rebalance}-end over the trailing window, every pair is re-scored using only bars before that date, aggregated to a ranking, and that ranking is checked against the next {freqCal(cfg.freq).horizons.map((h) => horizonLabel(h, cfg.freq)).join(" / ")} realised returns{cfg.freq === "hourly" ? " (60-minute bars: 35 ≈ 1 week, 147 ≈ 1 month)" : ""}. Rank corr. (IC) = Spearman(score, forward return). Top − bottom fifth = mean forward log return of the top-ranked fifth minus the bottom fifth. Nothing here peeks.</>}
              </span>
              <Hinted id="prk-val-years"><label className="flex items-center gap-1 text-muted-foreground">years
                <Input type="number" step="1" min={1} max={15} value={valYears} onChange={(e) => setValYears(Math.max(1, Math.min(15, +e.target.value || 5)))} className="h-7 w-14 text-xs" data-testid="prk-val-years" />
              </label></Hinted>
              <Hinted id="prk-val-all"><label className="flex items-center gap-1 text-muted-foreground cursor-pointer">
                <input type="checkbox" checked={valAll} onChange={(e) => setValAll(e.target.checked)} data-testid="prk-val-all" /> compare all presets ({cfg.basis === "close" ? "price" : "multiple"} basis)
              </label></Hinted>
              {valBusy ? (
                <Hinted id="prk-val-cancel"><Button size="sm" variant="destructive" className="h-7 px-2 text-xs gap-1" onClick={() => { valCancelRef.current = true; }} data-testid="prk-val-cancel"><Square className="w-3 h-3" /> Cancel {valProgress ? `(${valProgress.label} ${valProgress.done}/${valProgress.total})` : ""}</Button></Hinted>
              ) : (
                <Hinted id="prk-val-run"><Button size="sm" className="h-7 px-3 text-xs gap-1" onClick={() => void runValidation()} disabled={(result?.legs ?? legs).length < 5} data-testid="prk-val-run"><Play className="w-3 h-3" /> Run validation</Button></Hinted>
              )}
              <HintExplainer id="prk-val-run" />
              <span className="text-muted-foreground">judge: <b className="text-foreground">{valAll && !effLadder ? "all presets" : presetLabel}</b> · {effLadder ? <span data-testid="prk-val-ladder-label" title="Ladder validation: all three rules + each rung alone, month-end rebalances on the daily axis">{ladderLabel(effLadder)} ladder{ladderPresetLabel(effLadder) ? ` (${ladderPresetLabel(effLadder)})` : ""}</span> : FREQ_LABEL[cfg.freq] ?? "D"} · {cfg.basis === "close" ? "price" : cfg.basis} · {cfg.aggregation === "mean" ? "mean margin" : cfg.aggregation === "copeland" ? "Copeland" : "Bradley–Terry"} · {(result?.legs ?? legs).length} legs</span>
              {within && <span className="text-muted-foreground" data-testid="prk-val-within-note" title="Each group is validated as its own tournament; rank corr. and top − bottom fifth are measured on pooled within-group percentile ranks (returns demeaned by group), so sector drift cannot masquerade as pair skill">· within <b className="text-foreground">{pairingLevelLabel}</b> · {groupCount} {groupCount === 1 ? "group" : "groups"} · IC on pooled within-group ranks</span>}
              {valNote && <span className="text-amber-300" data-testid="prk-val-note">{valNote}</span>}
            </div>
            {valEntries.length > 1 && (
              <table className="text-[11px] border border-border rounded" data-testid="prk-val-compare">
                <thead className="text-[10px] text-muted-foreground bg-card/60">{(() => {
                  const c1: PrkValCtx = { h: valH1, rebal: freqCal(valEntries[0]?.freq).rebalanceLabel, k: 10 }, c2: PrkValCtx = { ...c1, h: valH2 };
                  return (<tr className="align-bottom">
                    <th className="text-left px-2 py-1"><VH k="judge" ctx={c1} align="left" /></th>
                    <th className="text-right px-2"><VH k="periods" ctx={c1} /></th>
                    <th className="text-right px-2"><VH k="ic" ctx={c1} /></th><th className="text-right px-2"><VH k="icT" ctx={c1} /></th><th className="text-right px-2"><VH k="icPos" ctx={c1} /></th><th className="text-right px-2"><VH k="spreadAnn" ctx={c1} /></th>
                    <th className="text-right px-2"><VH k="ic" ctx={c2} /></th><th className="text-right px-2"><VH k="icT" ctx={c2} /></th><th className="text-right px-2"><VH k="spreadAnn" ctx={c2} /></th>
                    <th className="text-right px-2 border-l border-border"><VH k="pairIc" ctx={c1} /></th>
                    <th className="text-right px-2"><VH k="excessIc" ctx={c1} /></th><th className="text-right px-2"><VH k="excessIcT" ctx={c1} /></th>
                    <th className="text-right px-2"><VH k="topAnn" ctx={c1} /></th>
                    <th className="text-right px-2"><VH k="excessShare" ctx={c1} /></th>
                  </tr>);
                })()}</thead>
                <tbody>
                  {valEntries.slice().sort((a, b) => (b.wf.summaries[0].icT ?? -99) - (a.wf.summaries[0].icT ?? -99)).map((en) => {
                    const [s1, s3] = en.wf.summaries; const idx = valEntries.indexOf(en);
                    return (
                      <tr key={en.label} className={`border-t border-border/40 cursor-pointer hover:bg-card ${valOpen === idx ? "bg-card" : ""}`} onClick={() => setValOpen(idx)}>
                        <td className="px-2 py-1 font-medium">{en.label}</td>
                        <td className="text-right px-2 font-mono">{s1.periods}</td>
                        <td className={`text-right px-2 font-mono ${(s1.meanIc ?? 0) > 0 ? "text-emerald-400" : "text-rose-400"}`}>{num2(s1.meanIc)}</td>
                        <td className="text-right px-2 font-mono">{num2(s1.icT)}</td>
                        <td className="text-right px-2 font-mono">{pct1(s1.hitRate)}</td>
                        <td className={`text-right px-2 font-mono ${(s1.annSpread ?? 0) > 0 ? "text-emerald-400" : "text-rose-400"}`}>{pct1(s1.annSpread)}</td>
                        <td className={`text-right px-2 font-mono ${(s3.meanIc ?? 0) > 0 ? "text-emerald-400" : "text-rose-400"}`}>{num2(s3.meanIc)}</td>
                        <td className="text-right px-2 font-mono">{num2(s3.icT)}</td>
                        <td className={`text-right px-2 font-mono ${(s3.annSpread ?? 0) > 0 ? "text-emerald-400" : "text-rose-400"}`}>{pct1(s3.annSpread)}</td>
                        {(() => { const p1 = en.pw.summaries[0]; return (<>
                          <td className={`text-right px-2 font-mono border-l border-border ${(p1.ic.direct.mean ?? 0) > 0 ? "text-emerald-400" : "text-rose-400"}`}>{num2(p1.ic.direct.mean)}</td>
                          <td className={`text-right px-2 font-mono ${(p1.ic.excess.mean ?? 0) > 0 ? "text-emerald-400" : "text-rose-400"}`}>{num2(p1.ic.excess.mean)}</td>
                          <td className="text-right px-2 font-mono">{num2(p1.ic.excess.t)}</td>
                          <td className={`text-right px-2 font-mono ${(p1.top.direct[0].ann ?? 0) > 0 ? "text-emerald-400" : "text-rose-400"}`}>{pct1(p1.top.direct[0].ann)}</td>
                          <td className="text-right px-2 font-mono">{pct1(en.pw.meanExcessShare)}</td>
                        </>); })()}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
            {valEntries[valOpen] && (() => {
              const en = valEntries[valOpen]; const wf = en.wf;
              const cum = wf.summaries[0].cumSpread;
              const W = 520, H = 90;
              const lo = Math.min(0, ...cum), hi = Math.max(0, ...cum);
              const sx = (i: number) => (cum.length > 1 ? (i / (cum.length - 1)) * (W - 8) + 4 : W / 2);
              const sy = (v: number) => (hi > lo ? H - 6 - ((v - lo) / (hi - lo)) * (H - 12) : H / 2);
              const path = cum.map((v, i) => `${i ? "L" : "M"}${sx(i).toFixed(1)},${sy(v).toFixed(1)}`).join(" ");
              return (
                <div className="border border-border rounded" data-testid="prk-val-result">
                  <div className="px-2 py-1.5 border-b border-border text-[11px] flex items-center gap-3 flex-wrap">
                    <b>{en.label}</b>
                    <span className="text-muted-foreground">{en.n} legs{en.groups ? <> in {en.groups} {en.level} groups (IC on pooled within-group ranks)</> : null} · {wf.rows.length} {freqCal(en.freq).rebalanceLabel} ({fmtAxisKey(wf.rows[0]?.date ?? "", tv)} → {fmtAxisKey(wf.rows[wf.rows.length - 1]?.date ?? "", tv)}) · {en.basis === "close" ? "price" : en.basis} · τ {en.tau} · conf≥{en.confMin} · {(en.ms / 1000).toFixed(1)}s</span>
                  </div>
                  <div className="grid grid-cols-2 gap-3 p-3">
                    {wf.summaries.map((sm) => (
                      <div key={sm.horizon} className="border border-border/60 rounded p-2 text-[11px]" data-testid={`prk-val-summary-${sm.horizon}`}>
                        <div className="font-semibold mb-1">{horizonLabel(sm.horizon, en.freq, true)} forward · {sm.periods} periods</div>
                        <div className="grid grid-cols-3 gap-x-3 gap-y-1">
                          <div><div className="text-muted-foreground">Avg rank corr.</div><div className={`font-mono text-sm ${(sm.meanIc ?? 0) > 0 ? "text-emerald-400" : "text-rose-400"}`}>{num2(sm.meanIc)}</div></div>
                          <div><div className="text-muted-foreground">Rank corr. t</div><div className={`font-mono text-sm ${Math.abs(sm.icT ?? 0) >= 2 ? "text-foreground" : "text-muted-foreground"}`}>{num2(sm.icT)}</div></div>
                          <div><div className="text-muted-foreground">% periods rank corr. &gt; 0</div><div className="font-mono text-sm">{pct1(sm.hitRate)}</div></div>
                          <div><div className="text-muted-foreground">Top − bottom fifth, per period</div><div className={`font-mono text-sm ${(sm.meanSpread ?? 0) > 0 ? "text-emerald-400" : "text-rose-400"}`}>{pct1(sm.meanSpread)}</div></div>
                          <div><div className="text-muted-foreground">Top − bottom fifth, ann.</div><div className={`font-mono text-sm ${(sm.annSpread ?? 0) > 0 ? "text-emerald-400" : "text-rose-400"}`}>{pct1(sm.annSpread)}</div></div>
                          <div><div className="text-muted-foreground">% periods top &gt; bottom</div><div className="font-mono text-sm">{pct1(sm.spreadHit)}</div></div>
                        </div>
                      </div>
                    ))}
                  </div>
                  {en.buckets && (
                    <div className="px-3 pb-3" data-testid="prk-val-align">
                      <div className="text-[11px] mb-1"><b>By alignment</b> <span className="text-muted-foreground">— forward return of each top-decided pair, taken in the top rung's direction, grouped by how the lower rungs lined up at the rebalance date (≈{en.buckets.topDecidedPairs.toLocaleString()} pairs per date). Pooled over pairs; t across {freqCal(en.freq).rebalanceLabel}. Bold t = |t| ≥ 2.</span></div>
                      <table className="text-[11px] w-full max-w-[900px]">
                        <thead className="text-[10px] text-muted-foreground"><tr>
                          <th className="text-left pr-2 py-0.5"><VH k="bucket" ctx={{ h: "" }} align="left" /></th>
                          {en.buckets.horizons.map((h) => { const c: PrkValCtx = { h: horizonLabel(h, en.freq), rebal: freqCal(en.freq).rebalanceLabel }; return <Fragment key={h}><th className="text-right pr-2"><VH k="bucketMean" ctx={c} /></th><th className="text-right pr-2"><VH k="bucketHit" ctx={c} /></th><th className="text-right pr-2"><VH k="bucketT" ctx={c} /></th><th className="text-right pr-2"><VH k="bucketPairs" ctx={c} /></th></Fragment>; })}
                        </tr></thead>
                        <tbody>
                          {en.buckets.buckets.map((b) => (
                            <tr key={b.key} className="border-t border-border/40" data-testid={`prk-val-align-${b.key}`} title={ALIGN_BUCKETS_HINT[b.key]}>
                              <td className="pr-2 py-0.5 font-medium">{b.label}</td>
                              {b.stats.map((st, hi) => <Fragment key={hi}>
                                <td className={`text-right pr-2 font-mono ${(st.mean ?? 0) > 0 ? "text-emerald-400" : (st.mean ?? 0) < 0 ? "text-rose-400" : "text-muted-foreground"}`}>{pct2(st.mean)}</td>
                                <td className="text-right pr-2 font-mono">{pct1(st.hit)}</td>
                                <td className={`text-right pr-2 font-mono ${Math.abs(st.t ?? 0) >= 2 ? "font-semibold text-foreground" : "text-muted-foreground"}`}>{num2(st.t)}</td>
                                <td className="text-right pr-2 font-mono text-muted-foreground">{st.pairs.toLocaleString()}</td>
                              </Fragment>)}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                  {en.fit && en.byJudge && (() => {
                    const f = en.fit;
                    const proposed = f.voterIdx.map((k, vi) => ({ k, label: en.byJudge![vi].label, cur: f.specs[k], w: Math.round(f.weights[vi] * 100) / 100, flip: f.signs[vi] < 0 }));
                    const apply = () => {
                      const specs = f.specs.map((sp, k) => { const p = proposed.find((x) => x.k === k); return p ? { ...sp, weight: p.w < 0.05 ? 0 : p.w, sign: (p.flip ? -sp.sign : sp.sign) as 1 | -1 } : { ...sp }; });
                      patch({ presetId: "custom", customSpecs: specs }); setShowJudgeEditor(true);
                    };
                    const good = (f.oosT ?? 0) >= 2 && (f.oosIc ?? 0) > 0;
                    return (
                      <div className="px-3 pb-2" data-testid="prk-fit">
                        <div className="text-[11px] flex items-center gap-2 flex-wrap">
                          <b>Fitted weights</b>
                          <span className="text-muted-foreground">walk-forward ridge (λ {f.lambda}) of {horizonLabel(wf.summaries[0].horizon, en.freq)} forward returns on the voters' as-of scores · {f.rows.toLocaleString()} name-dates over {f.dates} {freqCal(en.freq).rebalanceLabel} · fits on earlier dates only:</span>
                          <span className={`font-mono ${good ? "text-emerald-400" : "text-muted-foreground"}`} data-testid="prk-fit-oos">OOS IC {num2(f.oosIc)} (t {num2(f.oosT)}, {f.oosPeriods} periods)</span>
                          <span className="text-muted-foreground">· in-sample {num2(f.inIc)} · composite as run {num2(en.wf.summaries[0].meanIc)}</span>
                          <Hinted id="prk-fit-apply"><Button size="sm" variant={good ? "default" : "outline"} className="h-6 px-2 text-[11px]" onClick={apply} data-testid="prk-fit-apply">Apply to composite</Button></Hinted>
                        </div>
                        <div className="flex flex-wrap gap-1 mt-1">
                          {proposed.map((p) => (
                            <span key={p.k} className={`px-1.5 py-0.5 rounded border text-[10px] font-mono ${p.flip ? "border-rose-500/40" : "border-border"}`} data-testid={`prk-fit-weight-${p.k}`} title={`current weight ${p.cur.weight}${p.cur.sign < 0 ? " (flipped)" : ""} → proposed ${p.w}${p.flip ? " and flip the sign" : ""}; raw coefficient ${f.raw[f.voterIdx.indexOf(p.k)].toExponential(2)}`}>
                              {p.label}: {p.cur.weight} → <b>{p.w}</b>{p.flip ? " ⇄ flip" : ""}
                            </span>
                          ))}
                        </div>
                        {!good && <div className="text-[10px] text-amber-300 mt-1" data-testid="prk-fit-warn">The fitted composite does not beat noise out of sample (|t| &lt; 2) — on this universe the weights would fit noise. Shown for completeness; apply with care.</div>}
                      </div>
                    );
                  })()}
                  {en.byJudge && (
                    <div className="px-3 pb-3" data-testid="prk-val-members">
                      <div className="text-[11px] mb-1"><b>By member</b> <span className="text-muted-foreground">— each judge's votes alone, aggregated the same way; the composite row is the blend. Bold t = |t| ≥ 2.</span></div>
                      <table className="text-[11px] w-full">
                        <thead className="text-[10px] text-muted-foreground"><tr>
                          {(() => { const m1: PrkValCtx = { h: horizonLabel(wf.summaries[0].horizon, en.freq), rebal: freqCal(en.freq).rebalanceLabel }, m2: PrkValCtx = { ...m1, h: horizonLabel(wf.summaries[1]?.horizon ?? 0, en.freq) }; return (<>
                          <th className="text-left pr-2 py-0.5"><VH k="judge" ctx={m1} align="left" /></th><th className="text-left pr-2"><VH k="series" ctx={m1} align="left" /></th><th className="text-right pr-2"><VH k="weight" ctx={m1} /></th>
                          <th className="text-right pr-2"><VH k="ic" ctx={m1} /></th><th className="text-right pr-2"><VH k="icT" ctx={m1} /></th><th className="text-right pr-2"><VH k="icPos" ctx={m1} /></th><th className="text-right pr-2"><VH k="spreadPer" ctx={m1} /></th>
                          <th className="text-right pr-2"><VH k="ic" ctx={m2} /></th><th className="text-right pr-2"><VH k="icT" ctx={m2} /></th><th className="text-right pr-2"><VH k="spreadPer" ctx={m2} /></th>
                          </>); })()}
                        </tr></thead>
                        <tbody>
                          {[{ label: `Composite (${en.label})`, series: null as string | null, weight: null as number | null, sign: 1 as 1 | -1, wf: en.wf, composite: true }, ...en.byJudge.map((j) => ({ ...j, composite: false }))].map((j, k) => {
                            const [a, b] = j.wf.summaries;
                            const tone = (v: number | null | undefined) => ((v ?? 0) > 0 ? "text-emerald-400" : (v ?? 0) < 0 ? "text-rose-400" : "text-muted-foreground");
                            const tcls = (t: number | null | undefined) => (Math.abs(t ?? 0) >= 2 ? "font-semibold text-foreground" : "text-muted-foreground");
                            return (
                              <tr key={k} className={`border-t border-border/40 font-mono ${j.composite ? "bg-card/60" : ""}`} data-testid={j.composite ? "prk-val-member-composite" : `prk-val-member-${k - 1}`}>
                                <td className={`pr-2 py-0.5 font-sans ${j.composite ? "font-semibold" : ""}`}>{j.label}{j.sign < 0 ? " (flipped)" : ""}</td>
                                <td className="pr-2 font-sans text-muted-foreground">{j.series ?? (j.composite ? "" : "run basis")}</td>
                                <td className="text-right pr-2">{j.weight ?? ""}</td>
                                <td className={`text-right pr-2 ${tone(a.meanIc)}`}>{num2(a.meanIc)}</td><td className={`text-right pr-2 ${tcls(a.icT)}`}>{num2(a.icT)}</td><td className="text-right pr-2">{pct1(a.hitRate)}</td><td className={`text-right pr-2 ${tone(a.meanSpread)}`}>{pct1(a.meanSpread)}</td>
                                <td className={`text-right pr-2 ${tone(b?.meanIc)}`}>{num2(b?.meanIc)}</td><td className={`text-right pr-2 ${tcls(b?.icT)}`}>{num2(b?.icT)}</td><td className={`text-right pr-2 ${tone(b?.meanSpread)}`}>{pct1(b?.meanSpread)}</td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  )}
                  <div className="px-3 pb-2 text-[10px] text-muted-foreground">Cumulative top-minus-bottom quintile spread, {horizonLabel(wf.summaries[0].horizon, en.freq)} horizon, each {freqCal(en.freq).rebalance}-end (log return, not compounded)</div>
                  <div className="px-3 pb-3"><svg width={W} height={H} className="block" data-testid="prk-val-spark">
                    <line x1={0} x2={W} y1={sy(0)} y2={sy(0)} stroke="rgba(148,163,184,0.35)" strokeDasharray="3 3" />
                    <path d={path} fill="none" stroke={cum[cum.length - 1] >= 0 ? "#10b981" : "#f43f5e"} strokeWidth={1.5} />
                  </svg></div>
                  {en.pw && <PairLevelValidation pw={en.pw} freq={en.freq} />}
                  <div className="max-h-[360px] overflow-auto border-t border-border">
                    <table className="w-full text-[11px]">
                      <thead className="sticky top-0 z-20 bg-card text-[10px] text-muted-foreground [&_th]:bg-card"><tr>
                        {(() => { const r1: PrkValCtx = { h: horizonLabel(wf.summaries[0].horizon, en.freq) }, r2: PrkValCtx = { h: horizonLabel(wf.summaries[1]?.horizon ?? 0, en.freq) }; return (<>
                        <th className="text-left px-2 py-1"><VH k="rebalance" ctx={r1} align="left" /></th><th className="text-right px-2"><VH k="nScored" ctx={r1} /></th>
                        <th className="text-right px-2"><VH k="ic" ctx={r1} /></th><th className="text-right px-2"><VH k="topFifth" ctx={r1} /></th><th className="text-right px-2"><VH k="bottomFifth" ctx={r1} /></th><th className="text-right px-2"><VH k="spreadDate" ctx={r1} /></th>
                        <th className="text-right px-2"><VH k="ic" ctx={r2} /></th><th className="text-right px-2"><VH k="spreadDate" ctx={r2} /></th>
                        </>); })()}
                      </tr></thead>
                      <tbody>
                        {wf.rows.slice().reverse().map((row) => (
                          <tr key={row.date} className="border-t border-border/40 font-mono" data-testid={`prk-val-row-${row.date}`}>
                            <td className="px-2 py-0.5">{row.date}</td>
                            <td className="text-right px-2">{row.n[0]}</td>
                            <td className={`text-right px-2 ${(row.ic[0] ?? 0) > 0 ? "text-emerald-400" : (row.ic[0] ?? 0) < 0 ? "text-rose-400" : "text-muted-foreground"}`}>{num2(row.ic[0])}</td>
                            <td className="text-right px-2">{pct1(row.top[0])}</td>
                            <td className="text-right px-2">{pct1(row.bottom[0])}</td>
                            <td className={`text-right px-2 ${(row.spread[0] ?? 0) > 0 ? "text-emerald-400" : (row.spread[0] ?? 0) < 0 ? "text-rose-400" : "text-muted-foreground"}`}>{pct1(row.spread[0])}</td>
                            <td className={`text-right px-2 ${(row.ic[1] ?? 0) > 0 ? "text-emerald-400" : (row.ic[1] ?? 0) < 0 ? "text-rose-400" : "text-muted-foreground"}`}>{num2(row.ic[1])}</td>
                            <td className={`text-right px-2 ${(row.spread[1] ?? 0) > 0 ? "text-emerald-400" : (row.spread[1] ?? 0) < 0 ? "text-rose-400" : "text-muted-foreground"}`}>{pct1(row.spread[1])}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              );
            })()}
            {!valEntries.length && !valBusy && (
              <div className="text-[11px] text-muted-foreground" data-testid="prk-val-empty">No validation yet. Run it for the current judge, or tick “compare all presets” to see which question has historically ranked this universe.</div>
            )}
            {valBusy && !valEntries.length && (
              <div className="flex items-center gap-2 text-sm text-muted-foreground h-24 justify-center"><Loader2 className="w-4 h-4 animate-spin" /> {valProgress ? `${valProgress.label} ${valProgress.done}/${valProgress.total}` : "Starting…"}</div>
            )}
          </div>
        )}

        {result && derived && matrix && tab === "calls" && (
          <PairBookPanel legs={result.legs} matrix={matrix} order={derived.order} tau={cfg.tau} confMin={effConfMin} specs={result.specs}
            onDetail={(a, b) => setDetail({ a, b })} inWorkbook={(t) => workbookLegs.has(t)}
            prior={compareSnap ? { date: compareSnap.date, book: compareSnap.book } : null}
            snaps={mySnaps.filter((x) => x.date < result.ranAt.slice(0, 10)).map((x) => ({ id: x.id, date: x.date })).reverse()} compareId={compareId} onCompare={setCompareId} />
        )}
        {result && derived && matrix && tab === "calls" && (
          <div className="grid grid-cols-2 gap-3 p-3">
            <div className="border border-border rounded flex flex-col min-h-0" data-testid="prk-calls">
              <div className="px-2 py-1.5 border-b border-border text-[11px] flex items-center gap-2 flex-wrap">
                {ladderR ? (
                  <span className="inline-flex rounded border border-border overflow-hidden" data-testid="prk-calls-view">
                    <Hinted id="prk-calls-view-calls"><button className={`px-2 h-6 ${callsView === "calls" ? "bg-primary text-primary-foreground font-semibold" : "hover:bg-muted"}`} onClick={() => setCallsView("calls")} data-testid="prk-calls-view-calls">Strongest calls</button></Hinted>
                    <Hinted id="prk-calls-view-pullbacks"><button className={`px-2 h-6 border-l border-border ${callsView === "pullbacks" ? "bg-primary text-primary-foreground font-semibold" : "hover:bg-muted"}`} onClick={() => setCallsView("pullbacks")} data-testid="prk-calls-view-pullbacks">Pullbacks{pullbackRows.length ? ` (${pullbackRows.length})` : ""}</button></Hinted>
                  </span>
                ) : <b>Strongest calls</b>}
                {callsView === "calls" && <Hinted id="prk-call-min"><label className="flex items-center gap-1 text-muted-foreground">min |s| <Input type="number" step="0.05" min={0} max={1} value={callMin} onChange={(e) => setCallMin(+e.target.value || 0)} className="h-6 w-16 text-[11px]" data-testid="prk-call-min" /></label></Hinted>}
                <Hinted id="prk-call-max"><label className="flex items-center gap-1 text-muted-foreground">top <Input type="number" step="10" min={1} value={callMax} onChange={(e) => setCallMax(Math.max(1, +e.target.value || 1))} className="h-6 w-16 text-[11px]" data-testid="prk-call-max" /></label></Hinted>
                {ladderR > 0 && callsView === "calls" && (
                  <>
                    <Hinted id="prk-calls-min-align"><label className="flex items-center gap-1 text-muted-foreground">min aligned
                      <select value={effMinAlign} onChange={(e) => setCallMinAlign(+e.target.value)} className="h-6 bg-background border border-border rounded px-1 text-[11px]" data-testid="prk-calls-min-align">
                        {Array.from({ length: ladderR + 1 }, (_, a) => <option key={a} value={a}>{a}/{ladderR}</option>)}
                      </select>
                    </label></Hinted>
                    <HintExplainer id="prk-align-head" />
                  </>
                )}
                <span className="text-muted-foreground" data-testid="prk-calls-count">{callsView === "pullbacks" ? `${pullbackRows.length} pullbacks` : `${callRows.length} calls`}</span>
                <Hinted id="prk-send-wr" span><Button size="sm" className="h-6 px-2 text-[11px] gap-1 ml-auto" onClick={sendToWeeklyRanks} disabled={!callRows.length} data-testid="prk-send-wr">
                  <Trophy className="w-3 h-3" /> Send to Weekly Ranks{result.groups ? ` (${result.groups.length} lists)` : ""}
                </Button></Hinted>
                <Hinted id="prk-open-wall"><Button
                  size="sm" variant="outline" className="h-6 px-2 text-[11px] gap-1"
                  disabled={!result || !derived}
                  onClick={() => {
                    if (!result || !derived) return;
                    if (result.groups) { for (const g of result.groups) createWallFromTickers(`Pair Rank · ${result.presetLabel} · ${g.label}`, groupOrder(g.label)); }
                    else createWallFromTickers(`Pair Rank · ${result.presetLabel}`, derived.order.map((i) => result.legs[i]));
                    window.location.hash = "#/walls";
                  }}
                  data-testid="prk-open-wall"
                >
                  <WallIcon className="w-3 h-3" /> Wall
                </Button></Hinted>
                {pooledOrderIdx && (
                  <>
                    <Hinted id="prk-send-wr-pooled"><Button size="sm" variant="outline" className="h-6 px-2 text-[11px] gap-1" onClick={() => { const imp = pooledImport(); if (imp) stashWeeklyRanksImport(imp); }} disabled={!callRows.length} data-testid="prk-send-wr-pooled">
                      <Trophy className="w-3 h-3" /> Pooled list
                    </Button></Hinted>
                    <Hinted id="prk-wall-pooled"><Button size="sm" variant="outline" className="h-6 px-2 text-[11px] gap-1" onClick={() => { if (!result || !pooledOrderIdx) return; createWallFromTickers(`Pair Rank · ${result.presetLabel} · pooled within ${pooledLevelLabel}`, pooledOrderIdx.map((i) => result.legs[i])); window.location.hash = "#/walls"; }} data-testid="prk-wall-pooled">
                      <WallIcon className="w-3 h-3" /> Pooled wall
                    </Button></Hinted>
                  </>
                )}
              </div>
              <div className="max-h-[560px] overflow-auto">
                {callsView === "pullbacks" ? (
                  <div data-testid="prk-pullbacks">
                    <div className="px-2 py-1 text-[10px] text-muted-foreground border-b border-border/40">
                      Top rung {FREQ_LABEL[result.rungs![0].freq]} decided · lowest rung {FREQ_LABEL[result.rungs![ladderR - 1].freq]} opposed · ordered by the top rung's margin. The combined verdict may be neutral under the ladder rule — this is the setup list, not the ranking.
                    </div>
                    {pullbackRows.length === 0 && <div className="px-2 py-2 text-[11px] text-muted-foreground">No pullbacks at τ {cfg.tau}.</div>}
                    {pullbackRows.map((c, k) => {
                      const rr = rungReads(c.i, c.j)!;
                      return (
                        <div key={k} className="flex items-center gap-2 px-2 py-0.5 text-[11px] font-mono border-b border-border/40" data-testid={`prk-pullback-${k}`}>
                          <span className="text-muted-foreground w-6 text-right">{k + 1}.</span>
                          <button className="hover:underline" onClick={() => setDetail({ a: result.legs[c.i], b: result.legs[c.j] })}>{result.legs[c.i]} ▸ {result.legs[c.j]}</button>
                          <RungBars reads={rr.reads} tau={cfg.tau} />
                          <Hinted id="prk-pullback-align"><span className="text-amber-400" data-testid={`prk-pullback-align-${k}`}>{rr.align}/{ladderR} pullback</span></Hinted>
                          {result.groups && <span className="text-muted-foreground truncate max-w-[160px]" title={derived.groupOfIdx[c.i]}>{derived.groupOfIdx[c.i]}</span>}
                          <span className="text-muted-foreground ml-auto">#{derived.groupRank[c.i]} / #{derived.groupRank[c.j]}</span>
                        </div>
                      );
                    })}
                  </div>
                ) : callRows.map((c, k) => {
                  const rr = ladderR ? rungReads(c.i, c.j) : null;
                  return (
                    <div key={k} className="flex items-center gap-2 px-2 py-0.5 text-[11px] font-mono border-b border-border/40" data-testid={`prk-call-${k}`}>
                      <span className="text-muted-foreground w-6 text-right">{k + 1}.</span>
                      <button className="hover:underline" onClick={() => setDetail({ a: result.legs[c.i], b: result.legs[c.j] })}>{result.legs[c.i]} ▸ {result.legs[c.j]}</button>
                      <span className="text-emerald-400">{fmtS(c.s)}</span>
                      <span className="text-muted-foreground">conf {Math.round(matrix.conf[c.i * result.n + c.j] * 100)}%</span>
                      {rr && <RungBars reads={rr.reads} tau={cfg.tau} />}
                      {rr && (
                        <Hinted id="prk-call-align" hint={{ does: rr.pullback ? `${rr.align} of ${ladderR} rungs agree with the top rung; the lowest rung currently opposes it (pullback).` : `${rr.align} of ${ladderR} rungs agree with the top rung's direction.`, read: PRK_HINTS["prk-call-align"].does, note: PRK_HINTS["prk-call-align"].note }}><span className={rr.align >= ladderR ? "text-emerald-400" : rr.pullback ? "text-amber-400" : rr.align >= ladderR - 1 ? "" : "text-muted-foreground"} data-testid={`prk-call-align-${k}`}>
                          {rr.align}/{ladderR}{rr.pullback ? " pullback" : ""}
                        </span></Hinted>
                      )}
                      {result.groups && <span className="text-muted-foreground truncate max-w-[160px]" title={derived.groupOfIdx[c.i]}>{derived.groupOfIdx[c.i]}</span>}
                      <span className="text-muted-foreground ml-auto">#{derived.groupRank[c.i]} / #{derived.groupRank[c.j]}</span>
                    </div>
                  );
                })}
              </div>
            </div>
            <div className="border border-border rounded flex flex-col min-h-0" data-testid="prk-wr-compare">
              <div className="px-2 py-1.5 border-b border-border text-[11px] flex items-center gap-2">
                <GitCompareArrows className="w-3 h-3" /><b>Compare with a Weekly Ranks ranking</b>
                <Hinted id="prk-wr-select"><select value={compareWrKey} onChange={(e) => setCompareWr(e.target.value)} className="h-6 bg-background border border-border rounded px-1 text-[11px] ml-auto max-w-[200px]" data-testid="prk-wr-select">
                  <option value="">— pick a ranking —</option>
                  {wrLists.map((l) => <option key={l.id} value={l.id}>{l.name} ({l.order.length})</option>)}
                </select></Hinted>
              </div>
              {wrCompare ? (
                <div className="text-[11px]">
                  <div className="px-2 py-1 text-muted-foreground border-b border-border/40">
                    {wrCompare.commonCount} names in common · Spearman {wrCompare.spearman === null ? "—" : wrCompare.spearman.toFixed(2)} · churn {wrCompare.churn} · {wrCompare.entered.length} only here · {wrCompare.dropped.length} only in your list
                  </div>
                  <ColumnFilterBar cf={cfCalls} shown={moverRows.length} total={moverBase.length} className="px-2 py-1 border-b border-border/40" />
                  <div className="max-h-[520px] overflow-auto">
                    <table className="w-full">
                      <thead className="sticky top-0 z-20 bg-card [&_th]:bg-card text-[10px] text-muted-foreground"><tr>
                        {(["ticker", "to", "from", "delta"] as const).map((k) => { const c = colOf(PRK_CALLS, k, undefined); return (
                          <th key={k} className={`${k === "ticker" ? "text-left" : "text-right"} px-2 align-bottom`}><ColHead col={k} hintId={`prk-calls-col-${k}`} label={c.label} hint={c.hint} align={k === "ticker" ? "left" : "right"} filter={<ColumnFilterButton cf={cfCalls} columnKey={k} rows={moverBase} />} /></th>
                        ); })}
                      </tr></thead>
                      <tbody>
                        {moverRows.map((m) => (
                          <tr key={m.ticker} className="border-t border-border/40 font-mono">
                            <td className="px-2">{m.ticker}</td><td className="text-right px-2">{m.to}</td><td className="text-right px-2">{m.from}</td>
                            <td className={`text-right px-2 ${(m.delta ?? 0) > 0 ? "text-emerald-400" : (m.delta ?? 0) < 0 ? "text-rose-400" : "text-muted-foreground"}`}>{m.delta === null ? "" : m.delta > 0 ? `▲${m.delta}` : m.delta < 0 ? `▼${-m.delta}` : "="}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  <div className="px-2 py-1 text-[10px] text-muted-foreground">Places moved = your rank − Pair Rank's rank: ▲ means the charts like it more than you do.</div>
                </div>
              ) : (
                <div className="p-3 text-[11px] text-muted-foreground">Pick one of your Weekly Ranks lists to see where your book disagrees with the charts. “Send to Weekly Ranks” creates a new list there (never overwrites yours) seeded with this order and the calls on the left as pins; its engine then flags whatever the charts left unresolved.</div>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Pair detail overlay */}
      {detail && (
        <div className="fixed inset-0 z-40 bg-background flex flex-col" data-testid="prk-detail">
          <div className="flex items-center gap-3 px-3 py-2 border-b border-border flex-wrap">
            <span className="font-mono font-semibold text-sm">{detail.a} / {detail.b}</span>
            {detailVerdict && (
              <>
                <span className={`text-xs font-mono ${detailVerdict.s >= 0 ? "text-emerald-400" : "text-rose-400"}`} data-testid="prk-detail-s">
                  {detailVerdict.s >= 0 ? `${detail.a} ▸ ${detail.b}` : `${detail.b} ▸ ${detail.a}`} · s {fmtS(detailVerdict.s)} · conf {Math.round(detailVerdict.conf * 100)}% · {detailVerdict.bars} bars
                  {Math.abs(detailVerdict.s - detailVerdict.rawS) > 1e-6 && <span className="text-amber-400"> · override (judge said {fmtS(detailVerdict.rawS)})</span>}
                </span>
                {derived && <span className="text-xs text-muted-foreground">rank #{derived.rank[detailVerdict.i]} vs #{derived.rank[detailVerdict.j]}</span>}
                {detailVerdict.rungs && (
                  <span className="text-xs font-mono flex items-center gap-2" data-testid="prk-detail-rungs" title="Each rung's own verdict for this pair (top rung first) and how many agree with the top">
                    {detailVerdict.rungs.map((rg, k) => (
                      <span key={k} className={`${k === 0 ? "font-semibold" : ""} ${Math.abs(rg.s) < cfg.tau || rg.conf < effConfMin ? "text-muted-foreground" : rg.s >= 0 ? "text-emerald-400" : "text-rose-400"}`}>{FREQ_LABEL[rg.freq]} {fmtS(rg.s)}</span>
                    ))}
                    <span className="text-muted-foreground">aligned {detailVerdict.align ?? 0}/{detailVerdict.rungs.length}</span>
                  </span>
                )}
              </>
            )}
            <div className="ml-auto flex items-center gap-1">
              <Hinted id="prk-detail-swap"><Button size="sm" variant="outline" className="h-7 px-2 text-xs" onClick={() => setDetail({ a: detail.b, b: detail.a })} data-testid="prk-detail-swap"><Repeat className="w-3 h-3" /></Button></Hinted>
              <Hinted id="prk-detail-trust-a" hint={{ does: `Override the verdict to ${detail.a} ▸ ${detail.b}; the ranking and Logic Check use the override until removed.` }}><Button size="sm" variant="outline" className="h-7 px-2 text-xs" onClick={() => setOverride(detail.a, detail.b, 1)} data-testid="prk-detail-trust-a">Trust {detail.a} ▸ {detail.b}</Button></Hinted>
              <Hinted id="prk-detail-trust-b" hint={{ does: `Override the verdict to ${detail.b} ▸ ${detail.a}; the ranking and Logic Check use the override until removed.` }}><Button size="sm" variant="outline" className="h-7 px-2 text-xs" onClick={() => setOverride(detail.b, detail.a, 1)} data-testid="prk-detail-trust-b">Trust {detail.b} ▸ {detail.a}</Button></Hinted>
              {overrides.some((o) => (o.a === detail.a && o.b === detail.b) || (o.a === detail.b && o.b === detail.a)) && (
                <Hinted id="prk-detail-unoverride"><Button size="sm" variant="outline" className="h-7 px-2 text-xs text-amber-400" onClick={() => removeOverride(detail.a, detail.b)} data-testid="prk-detail-unoverride">Remove override</Button></Hinted>
              )}
              <Hinted id="prk-detail-open-pairs"><Button size="sm" variant="outline" className="h-7 px-2 text-xs gap-1" onClick={() => navigateToPairs(detail.a, detail.b)} data-testid="prk-detail-open-pairs"><ExternalLink className="w-3 h-3" /> Open in Pairs</Button></Hinted>
              <Hinted id="prk-detail-close"><Button size="sm" variant="ghost" className="h-7 px-2" onClick={() => setDetail(null)} data-testid="prk-detail-close"><X className="w-4 h-4" /></Button></Hinted>
            </div>
          </div>
          {detailVerdict && (
            <div className="px-3 py-1.5 border-b border-border text-[11px] flex flex-wrap gap-x-4 gap-y-0.5" data-testid="prk-detail-why">
              {detailVerdict.parts.map(({ spec, v }, k) => {
                const def = getJudge(spec.id, judgeExtras([spec]));
                return <span key={k} className="font-mono"><span className="text-muted-foreground">{def?.label ?? spec.id}{spec.sign < 0 ? " (fade)" : ""} ×{spec.weight}</span> <span className={v >= 0 ? "text-emerald-400" : "text-rose-400"}>{fmtS(v)}</span></span>;
              })}
              <span className="w-full text-muted-foreground whitespace-pre-wrap">{detailVerdict.why}</span>
            </div>
          )}
          {detailData && !detailSpread && detailData.ratio.length > 5 && (
            <PairMaStrip labelA={detail.a} labelB={detail.b} a={detailData.legA} b={detailData.legB} cfg={pairMaCfg} onCfg={setPairMaCfg}
              testid="prk-detail-ma-strip" className="px-3 py-1 border-b border-border" />
          )}
          <div className="flex-1 min-h-0 flex flex-col">
            {detailData && detailData.ratio.length > 5 ? (
              <PairDetailCharts
                legs={{ a: detail.a, b: detail.b }}
                stack={detailStack ?? undefined}
                ratioSeries={detailData.ratio}
                zScoreSeries={detailData.z}
                ratioTitle={`${detailSpread ? "Spread" : "Ratio"}: ${detail.a} ${detailSpread ? "−" : "/"} ${detail.b} — ${result?.basis === "close" || !result ? "Price" : result.basis}${(result?.freq ?? cfg.freq) === "hourly" ? " · hourly run, session closes" : ""} (${detailData.ratio.length} pts)`}
                zScoreTitle={`${detailSpread ? "Spread" : "Ratio"} Z (expanding, sample σ)`}
                indicatorsMap={detailIndicators}
                onChangeIndicatorsMap={setDetailIndicators}
                rangeStorageKey="reit-viz:pair-rank:detail-range"
                initialFreq={(() => { const f = result?.freq ?? cfg.freq; return f === "weekly" || f === "monthly" ? f : undefined; })()}
              />
            ) : (
              <div className="flex-1 flex items-center justify-center text-sm text-muted-foreground gap-2"><Loader2 className="w-4 h-4 animate-spin" /> {detailData ? "Insufficient overlapping history." : "Loading…"}</div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
