// Pair Rank's settings (pages/PairRank.tsx): its defaults, and how a run's settings, its names in scope and its
// judges are worked out from them. Moved out of the page as they stood, so that the page and the connector's
// pair_rank (server/alerts/pageRuns.ts, which runs lib/pairRankAlert in the screens' worker) read one rule.
import { isPercentMetric } from "@/lib/dataService";
import { visibleClassKey, type ClassTaxonomy } from "@/lib/classTaxonomy";
import { catalogJudges } from "@/lib/pairRankCatalog";
import { pipeJudgesFor } from "@/lib/pairRankPipe";
import type { PairRankRunCfg } from "@/lib/pairRankAlert";
import {
  DEFAULT_COMBINE, DEFAULT_LADDER, DEFAULT_PAIRING, JUDGE_PRESETS, getJudge, getPreset, partitionLegs, sortRungs, WITHIN_CONF_MIN, ladderLabel, ladderPresetLabel,
  type Aggregation, type BasisMode, type CombineCfg, type Frequency, type JudgeDef, type JudgeSpec, type LadderCfg, type Pairing, type Partition,
} from "@/lib/pairRank";

export type GroupLevel = "none" | "economy" | "sector" | "subsector" | "industryGroup" | "industry" | "subindustry";

export interface PairRankConfig {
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

export const PAIR_RANK_DEFAULTS: PairRankConfig = {
  presetId: "trend", customSpecs: JUDGE_PRESETS[0].specs, aggregation: "mean", tau: 0.1, confMin: 0.5, freq: "daily", basis: "close", minBars: 126, groupBy: "none",
  pairing: DEFAULT_PAIRING, rankView: "group", rankColsLevel: "none", basisMode: "auto", showJudgeRanks: false, combine: DEFAULT_COMBINE,
  mode: "single", ladder: DEFAULT_LADDER, partial: false,
};

/** The multiple a valuation preset starts on when the run was on price (the page's `choosePreset`). */
export const PRESET_MULTIPLE = "P/FFO (FY1)";

/** Judge families that read workbook metrics; price-only legs have none. */
export const NON_PRICE_FAMILIES = new Set<string>(["value", "estimates", "event"]);

/** Extra judges a set of specs needs: the screener catalog + their builder pipes (lib/pairRankPipe). */
export function judgeExtras(specs: JudgeSpec[]): Record<string, JudgeDef> {
  return { ...catalogJudges(), ...pipeJudgesFor(specs) };
}

/** What picking a known preset changes (the page's `choosePreset`): its judges, neutral band and confidence floor, and
 *  a valuation preset's multiple. Null for an id that isn't a preset. */
export function presetPatch(cfg: Pick<PairRankConfig, "basis">, id: string): Partial<PairRankConfig> | null {
  const p = getPreset(id);
  if (!p) return null;
  return { presetId: id, tau: p.tau, confMin: p.confMin, basis: p.basis === "multiple" ? (cfg.basis === "close" ? PRESET_MULTIPLE : cfg.basis) : "close" };
}

// A judge as the page adds it to a composite, and the judges a connector asks for: lib/pairRankComposites.
export { addedJudge, askedJudges, compositePatch } from "@/lib/pairRankComposites";

/** The run's judges as picked, before builder judges are resolved, and the preset's label. */
export function presetSpecs(cfg: Pick<PairRankConfig, "presetId" | "customSpecs">): { rawSpecs: JudgeSpec[]; presetLabel: string } {
  const preset = getPreset(cfg.presetId);
  return {
    rawSpecs: cfg.presetId === "custom" ? cfg.customSpecs : (preset?.specs ?? JUDGE_PRESETS[0].specs),
    presetLabel: cfg.presetId === "custom" ? "Custom composite" : (preset?.label ?? ""),
  };
}

/** The pairing a run uses: within a level the loaded taxonomy shows, at least 2 names a group; else all pairs. */
export function pairingOf(cfg: Pick<PairRankConfig, "pairing">, tax: ClassTaxonomy): Pairing {
  const p = cfg.pairing ?? DEFAULT_PAIRING;
  if (p.mode !== "within") return DEFAULT_PAIRING;
  return { mode: "within", level: visibleClassKey(p.level, tax), minGroup: Math.max(2, Math.floor(p.minGroup || 2)) };
}

/** The names a run ranks. In within mode cost is Σ C(n_g,2), not C(N,2); names in groups below the minimum or
 *  without a value at the level are left out. */
export function scopeOf(legsAll: string[], pairing: Pairing, groupOf: (t: string) => string): { legs: string[]; partition: Partition | null } {
  if (pairing.mode !== "within") return { legs: legsAll, partition: null };
  const minGroup = pairing.minGroup;
  const pre = partitionLegs(legsAll, groupOf, minGroup);
  const kept = pre.groups.flatMap((g) => g.idx.map((i) => legsAll[i])).sort();
  return { legs: kept, partition: partitionLegs(kept, groupOf, minGroup) };
}

/** Within mode, the names a run leaves out: in a group below the minimum, or with no value at the level. */
export function skippedOf(legsAll: string[], legs: string[], groupOf: (t: string) => string, within: boolean): { small: string[]; unclassified: string[] } {
  if (!within) return { small: [], unclassified: [] };
  const inLegs = new Set(legs);
  return { small: legsAll.filter((t) => !inLegs.has(t) && groupOf(t)), unclassified: legsAll.filter((t) => !groupOf(t)) };
}

/** Confidence floor actually applied: cross-group "no pair" cells carry conf 0 and must never count as decided. */
export const confMinOf = (cfg: Pick<PairRankConfig, "confMin">, within: boolean): number => (within ? Math.max(cfg.confMin, WITHIN_CONF_MIN) : cfg.confMin);

/** Ratio vs spread: auto = spread for %-type metrics (yields, growth, margins — any sign), ratio otherwise. */
export const basisModeOf = (cfg: Pick<PairRankConfig, "basisMode" | "basis">): BasisMode =>
  cfg.basisMode === "ratio" || cfg.basisMode === "spread" ? cfg.basisMode : isPercentMetric(cfg.basis) ? "spread" : "ratio";

export const combineOf = (cfg: Pick<PairRankConfig, "combine">): CombineCfg => ({ ...DEFAULT_COMBINE, ...(cfg.combine ?? {}) });

/** Ladder in play (≥ 2 distinct rungs, top first) or null in single mode. */
export function ladderOf(cfg: Pick<PairRankConfig, "mode" | "ladder">): LadderCfg | null {
  if (cfg.mode !== "ladder") return null;
  const rungs = sortRungs(cfg.ladder?.rungs ?? DEFAULT_LADDER.rungs);
  return rungs.length >= 2 ? { rungs, rule: cfg.ladder?.rule ?? "ladder", ...(cfg.ladder?.presets ? { presets: cfg.ladder.presets } : {}) } : null;
}

/** Frequency the run is keyed under: the top rung of a ladder, else the single frequency. */
export const freqOf = (cfg: Pick<PairRankConfig, "freq">, ladder: LadderCfg | null): Frequency => (ladder ? ladder.rungs[0] : cfg.freq);

/** Whether the run can start: 3 names, or one group in within mode, and 2 rungs for a ladder. */
export const canRunOf = (cfg: Pick<PairRankConfig, "mode" | "ladder">, scope: { legs: string[]; partition: Partition | null }, within: boolean): boolean =>
  (within ? (scope.partition?.groups.length ?? 0) >= 1 : scope.legs.length >= 3) && (cfg.mode !== "ladder" || sortRungs(cfg.ladder?.rungs ?? DEFAULT_LADDER.rungs).length >= 2);

/** Price-only legs have no multiples, estimates or event data, so a run that needs them would rank those names on
 *  nothing. Say so rather than run. */
export function priceGateOf(specs: JudgeSpec[], basis: string): string | null {
  const cat = judgeExtras(specs);
  const needs = specs.map((s) => getJudge(s.id, cat)).filter((j) => j && NON_PRICE_FAMILIES.has(j.family)).map((j) => j!.label);
  if (basis !== "close") return `Price-only names have no "${basis}". Set the basis to close or use Workbook.`;
  return needs.length ? `Price-only names can't be judged on ${[...new Set(needs)].join(", ")}. Pick a price judge or use Workbook.` : null;
}

/** The run's settings as the page hands them to lib/pairRankAlert (its "Alert me" spec's `cfg`). */
export function runCfgOf(cfg: PairRankConfig, within: boolean): PairRankRunCfg {
  const ladder = ladderOf(cfg);
  return {
    aggregation: cfg.aggregation, tau: cfg.tau, confMin: confMinOf(cfg, within), freq: freqOf(cfg, ladder), basis: cfg.basis, basisMode: basisModeOf(cfg),
    minBars: cfg.minBars, combine: combineOf(cfg), ...(ladder ? { ladder } : {}), ...(cfg.partial ? { partial: true } : {}),
  };
}

/** The page's "Alert me" (pages/PairRank.tsx): its name for the nightly screen. */
export const pairRankScreenName = (presetLabel: string, legs: number): string => `Pair Rank · ${presetLabel} · ${legs} names`;

/** The page's "Alert me" (pages/PairRank.tsx), moved here as it stood: the nightly re-rank of the names in scope with
 *  the run's judges and settings, and what it reports (names entering the top or bottom). The connector's screen
 *  (server/alerts/pageScreenSpecs.ts) calls it on the same pieces the page's run reads. */
export function pairRankScreenSpec(a: {
  cfg: PairRankConfig; within: boolean; canRun: boolean; levelLabel: string; scope: { legs: string[]; partition: Partition | null };
  specs: JudgeSpec[]; presetLabel: string; pairing: Pairing;
}): { error: string } | { spec: Record<string, unknown>; summary: string } {
  const { cfg, within, canRun, levelLabel: pairingLevelLabel, scope, specs: activeSpecs, presetLabel, pairing } = a;
  const legs = scope.legs;
  const effLadder = ladderOf(cfg);
  const groupCount = scope.partition?.groups.length ?? 0;
  if (!canRun) return { error: within ? `No ${pairingLevelLabel} group has enough names.` : "Need at least 3 legs in scope." };
  const runCfg = runCfgOf(cfg, within);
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
}
