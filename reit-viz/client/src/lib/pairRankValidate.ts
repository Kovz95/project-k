// Pair Rank's walk-forward validation (the page's Validate tab), as the page runs it on one frequency: the legs and
// groups with enough history, the rebalance dates, the judge sets, each scoring job's payload, and what is made of
// the as-of verdicts (IC and quintile spreads, the pair book, each member alone, the fitted weights). Moved out of
// pages/PairRank.tsx as it stood, so the page (which scores the jobs on its worker pool) and the connector's run
// (server/alerts/pageRuns.ts, which scores them in its thread) compute one validation. See docs/pair-rank-plan.md.
import {
  JUDGE_PRESETS, WITHIN_CONF_MIN, BARS_PER_SESSION, freqCal, getJudge, isGateSpec, judgeSeriesKey, memberValidate, buildFitRows,
  fitMemberWeights, pairCount, pairWalkForwardEval, partitionLegs, rankMeanFromParts, rebalanceIndices, stitchValidateResults, walkForwardEval,
  type Aggregation, type CombineCfg, type FitWeightsResult, type Frequency, type JudgeDef, type JudgeSpec, type LadderRule, type AlignBucketResult,
  type PairGroup, type PairWFResult, type Panel, type ValidatePayload, type ValidateResult, type WalkForwardResult,
} from "@/lib/pairRank";
import { CATALOG_JUDGE_PREFIX } from "@/lib/pairRankCatalog";
import { sourceLabel } from "@/lib/pairRankPipe";
import { judgeExtras } from "@/lib/pairRankSettings";
import type { TimeValue } from "@/lib/dataService";

/** Pair book sizes and the most pairs one name may hold in a book. */
export const VAL_TOP_KS = [10, 25];
export const VAL_NAME_CAP = 3;
/** The basis as the page names it. */
export const basisLabelOf = (basis: string): string => (basis === "close" ? "price" : basis);

export interface ValidationEntry {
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

/** One judge set a validation scores: the run's own, or each preset of the basis ("compare all presets"). */
export interface ValidationSet { label: string; presetId: string; specs: JudgeSpec[]; tau: number; confMin: number }

/** The settings of the run being validated that the validation reads. */
export interface ValidationCfg { basis: string; freq: Frequency; minBars: number; aggregation: Aggregation; tau: number; presetId: string }

/** The legs with `minBars` of the basis and, within groups, the groups they make: within mode re-partitions after
 *  the history filter and validates each group as its own tournament. */
export function validationScope(
  useLegs: string[], closes: Map<string, TimeValue[]>, cfg: Pick<ValidationCfg, "basis" | "minBars">,
  within: { groupOf: (t: string) => string; minGroup: number; levelLabel: string } | null,
): { usable: string[]; valGroups: PairGroup[] } {
  const withHistory = useLegs.filter((l) => (closes.get(l)?.length ?? 0) >= cfg.minBars);
  let usable: string[]; let valGroups: PairGroup[];
  if (within) {
    const minGroup = within.minGroup;
    const pre = partitionLegs(withHistory, within.groupOf, minGroup);
    usable = pre.groups.flatMap((g) => g.idx.map((i) => withHistory[i])).sort();
    valGroups = partitionLegs(usable, within.groupOf, minGroup).groups;
    if (!valGroups.length || usable.length < 5) throw new Error(`Only ${usable.length} name(s) in ${within.levelLabel} groups with ≥${cfg.minBars} bars of "${cfg.basis}".`);
  } else {
    usable = withHistory;
    if (usable.length < 5) throw new Error(`Only ${usable.length} leg(s) have ≥${cfg.minBars} bars of "${cfg.basis}".`);
    valGroups = [{ label: "", idx: usable.map((_, i) => i) }];
  }
  return { usable, valGroups };
}

/** The rebalance dates scored: the last `valYears` years of them past the warm-up, with a full first horizon after. */
export function validationDates(panel: Panel, cfg: Pick<ValidationCfg, "basis" | "freq" | "minBars">, valYears: number): number[] {
  const cal = freqCal(cfg.freq);
  const T = panel.dates.length;
  // minBars + 60 are trading days; W/M panels are on the daily axis, the H panel is hourly.
  const warm = Math.round((cfg.minBars + 60) * (cfg.freq === "hourly" ? BARS_PER_SESSION.hourly : 1));
  const all = rebalanceIndices(panel.dates, cfg.freq).filter((i) => i + 1 >= warm && i + cal.horizons[0] < T).map((i) => i + 1);
  const endIdxs = all.slice(-Math.max(6, Math.round(valYears * cal.periodsPerYear)));
  if (endIdxs.length < 6) throw new Error(`Only ${endIdxs.length} usable ${cal.rebalanceLabel} — not enough history for "${cfg.basis}" (need ≥${warm} bars before the first rebalance).`);
  return endIdxs;
}

/** The judge sets: the run's own, or every preset of its basis with their own band and floor. */
export function validationSets(cfg: Pick<ValidationCfg, "basis" | "tau" | "presetId">, all: boolean, within: boolean, presetLabel: string, activeSpecs: JudgeSpec[], effConfMin: number): ValidationSet[] {
  const wantBasis = cfg.basis === "close" ? "close" : "multiple";
  return all
    ? JUDGE_PRESETS.filter((p) => p.basis === wantBasis).map((p) => ({ label: p.label, presetId: p.id, specs: p.specs, tau: p.tau, confMin: within ? Math.max(p.confMin, WITHIN_CONF_MIN) : p.confMin }))
    : [{ label: presetLabel, presetId: cfg.presetId, specs: activeSpecs, tau: cfg.tau, confMin: effConfMin }];
}

export interface ValidationJob { gi: number; g: PairGroup; slice: number[] }
/** Jobs = group × round-robin slice of the rebalance dates, pulled by `lanes` lanes. All-pairs mode is the single
 *  group over every leg. Within mode scores each group's sub-panel ON THE FULL DATE AXIS so the endIdxs line up. */
export function validationJobs(valGroups: PairGroup[], endIdxs: number[], lanes: number): ValidationJob[] {
  const dateSlices: number[][] = Array.from({ length: Math.min(lanes, endIdxs.length) }, () => []);
  endIdxs.forEach((e, k) => dateSlices[k % dateSlices.length].push(e));
  return valGroups.flatMap((g, gi) => dateSlices.map((slice) => ({ gi, g, slice })));
}

/** One job's scoring payload (the worker's "validate" message, or scorePairsAtDates in the thread). */
export function validationPayload(panel: Panel, extraFull: Record<string, Float64Array[]> | null, job: ValidationJob, set: ValidationSet, cfg: Pick<ValidationCfg, "minBars" | "freq">, combineCfg: CombineCfg): ValidatePayload {
  const panelsFor = extraFull ? Object.fromEntries(Object.entries(extraFull).map(([k, arrs]) => [k, job.g.idx.map((i) => arrs[i])])) : undefined;
  return { dates: panel.dates, series: job.g.idx.map((i) => panel.series[i]), panels: panelsFor, specs: set.specs, n: job.g.idx.length, minBars: cfg.minBars, freq: cfg.freq, endIdxs: job.slice, keepParts: set.specs.length > 1 || combineCfg.rule === "rankMean", combine: combineCfg };
}

/** Each date's verdicts from the jobs' slices, in date order. */
export function mergeDates(rs: Array<ValidateResult | null>): ValidateResult {
  const flat: Array<{ e: number; s: Float32Array; c: Float32Array; p?: Float32Array }> = [];
  rs.forEach((r) => { if (r) r.endIdxs.forEach((e, k) => flat.push({ e, s: r.s[k], c: r.conf[k], p: r.parts?.[k] })); });
  flat.sort((a, b) => a.e - b.e);
  const allParts = flat.length > 0 && flat.every((f) => !!f.p);
  return { endIdxs: flat.map((f) => f.e), s: flat.map((f) => f.s), conf: flat.map((f) => f.c), ...(allParts ? { parts: flat.map((f) => f.p!) } : {}) };
}

/** What one set's scored jobs come to: the walk-forward of its ranking, its pair book, each member alone and the
 *  fitted weights' proposal. */
export function validationEntry(a: {
  set: ValidationSet; outs: Array<{ gi: number; r: ValidateResult | null }>; valGroups: PairGroup[]; usable: string[]; within: boolean; levelLabel: string;
  panel: Panel; returnSeries: Float64Array[]; cfg: Pick<ValidationCfg, "basis" | "freq" | "aggregation">; combineCfg: CombineCfg; ms: number;
}): ValidationEntry {
  const { set, outs, valGroups, usable, within, panel, returnSeries, cfg, combineCfg } = a;
  const cal = freqCal(cfg.freq);
  const extra: Record<string, JudgeDef> | undefined = judgeExtrasIfNeeded(set.specs);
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
  return { label: set.label, presetId: set.presetId, basis: cfg.basis, freq: cfg.freq, aggregation: cfg.aggregation, tau: set.tau, confMin: set.confMin, wf, pw, n: usable.length, ms: a.ms, groups: within ? valGroups.length : undefined, level: within ? a.levelLabel : undefined, byJudge, fit };
}

/** The catalog and builder judges a set's specs need, or none (the page's `needsExtras ? judgeExtras : undefined`). */
export function judgeExtrasIfNeeded(specs: JudgeSpec[]): Record<string, JudgeDef> | undefined {
  return specs.some((s) => s.id.startsWith(CATALOG_JUDGE_PREFIX) || s.id.startsWith("pipe:")) ? judgeExtras(specs) : undefined;
}

/** The set the page opens first: the strongest first-horizon IC t-stat. */
export function bestEntry(entries: ValidationEntry[]): number {
  let best = 0;
  entries.forEach((en, i) => { if ((en.wf.summaries[0].icT ?? -99) > (entries[best].wf.summaries[0].icT ?? -99)) best = i; });
  return best;
}
