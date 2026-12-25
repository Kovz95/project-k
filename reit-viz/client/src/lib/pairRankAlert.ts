// Pair Rank — the page's run (pages/PairRank.tsx `run` + its `derived` memo)
// as one inline function for the nightly alert (server/alerts/adapters.ts):
// load closes → usable legs → panel → pairwise verdicts (one chunk instead of
// worker chunks; the kernel is the same scorePairChunk) → the user's saved
// manual overrides → aggregate → order.
import { getMetricSeries, type TimeValue } from "@/lib/dataService";
import { loadPairSeries, hourlyBasisOk, HOURLY_BASIS_NOTE } from "@/lib/pairRankSeries";
import { loadServerPref } from "@/lib/serverPrefs";
import { catalogJudges, CATALOG_JUDGE_PREFIX } from "@/lib/pairRankCatalog";
import { pipeJudgesFor, resolvePipeSpecs, isLegPipeMetric, PIPE_JUDGE_PREFIX, type IndicatorPipe } from "@/lib/pairRankPipe";
import { loadLegPipeCloses } from "@/lib/pairRankPipeLoad";
import {
  buildPanel, pairCount, scorePairChunk, applyOverrides, aggregate, aggregateGrouped, orderByScore, judgeHash, scopeHash,
  partitionLegs, stitchGroupChunks, pairingKey, WITHIN_CONF_MIN, basisKey, distinctJudgeSeries, judgeSeriesKey, extraPanelsFor,
  rankMeanFromParts, setMatrixFromPairs, sortRungs, rungSpecs, combineRungs, deriveResult, triangleCensus,
  type JudgeSpec, type Frequency, type Aggregation, type Override, type Pairing, type PairGroup, type BasisMode, type JudgeSeries, type CombineCfg, type LadderCfg,
} from "@/lib/pairRank";

/** Same key the page syncs overrides under (scope hash : judge hash → overrides). */
export const PAIR_RANK_OVERRIDES_KEY = "reit-viz:pair-rank:overrides";

export interface PairRankRunCfg {
  aggregation: Aggregation; tau: number; confMin: number; freq: Frequency; basis: string; minBars: number;
  /** "spread" = x = A − B on raw values (additive metrics); default / absent = log ratio. */
  basisMode?: BasisMode;
  /** Combination rule (plan C3); absent = weighted mean. */
  combine?: CombineCfg;
  /** Top-down ladder (docs/pair-rank-mtf-plan.md L4): rungs + rule (+ per-rung presets); `freq` is then ignored. */
  ladder?: LadderCfg;
  /** Weekly / monthly: include the forming period (default false = closed bars only). */
  partial?: boolean;
}

/** A within-group alert stores its groups resolved at creation time (like `legs`). */
export interface PairRankAlertGroup { label: string; legs: string[] }

export interface PairRankOrderResult {
  order: string[]; scores: number[]; dropped: string[]; lastDate: string;
  /** Ladder run: mean rungs agreeing with the top over each name's top-decided pairs, and the rung count. */
  aligned?: Record<string, number>; rungCount?: number;
  /** Within-group run: one ranking per group (label order). */
  groups?: Array<{ label: string; order: string[]; scores: number[] }>;
  /** With `detail` (the connector's pair_rank): the page's derived numbers (lib/pairRankStats deriveResult). */
  detail?: PairRankDetail;
}

/** What the page's Rank and Calls tabs show for a run, by name (pages/PairRank.tsx, its rows from `derived`). */
export interface PairRankDetail {
  /** In the run's order (groups in label order in within mode). `neutral` counts group-mates not decided. */
  rows: Array<{
    t: string; place: number; score: number; wins: number; losses: number; neutral: number; margin: number; agree: number | null;
    best: string | null; worst: string | null; group: string; groupSize: number; pooled: number | null;
  }>;
  /** The strongest decided pairs, `a` over `b` by `s` (the Calls tab, strongest first). */
  calls: Array<{ a: string; b: string; s: number }>;
  /** Within mode: each group's size, pairs and how consistent its verdicts are (1 = no cycle). */
  groups: Array<{ label: string; size: number; pairs: number; consistency: number; cyclic: number; decided: number }> | null;
  /** All pairs: how consistent the verdicts are (1 − cyclic triangles ÷ decided ones). */
  consistency: number | null;
  decidedPairs: number;
  neutralPairs: number;
}

/** The series of every judge that reads its own (a multiple, an estimate, a built indicator): one
 *  closes map per distinct (metric, mode). Shared with Daily Ranks (lib/dailyRankRun). */
export async function loadJudgeSeries(legs: string[], specs: JudgeSpec[], basis: string): Promise<Map<string, { series: JudgeSeries; closes: Map<string, TimeValue[]> }>> {
  const out = new Map<string, { series: JudgeSeries; closes: Map<string, TimeValue[]> }>();
  const legPipes = new Map<string, IndicatorPipe>();
  for (const sp of specs) if (sp.pipe && sp.series && isLegPipeMetric(sp.series.metric)) legPipes.set(sp.series.metric, sp.pipe);
  const loadPlain = async (syms: string[], metric: string) => {
    const m = new Map<string, TimeValue[]>();
    for (const leg of syms) { try { m.set(leg, (await getMetricSeries(leg, metric)).filter((p) => Number.isFinite(p.value))); } catch { /* skip leg */ } }
    return m;
  };
  for (const sr of distinctJudgeSeries(specs)) {
    const lp = isLegPipeMetric(sr.metric) ? legPipes.get(sr.metric) : undefined;
    if (lp) { out.set(judgeSeriesKey(sr), { series: sr, closes: await loadLegPipeCloses(legs, lp, { basis, loadSeries: loadPlain }) }); continue; }
    const m = new Map<string, TimeValue[]>();
    for (const leg of legs) {
      try { m.set(leg, (await getMetricSeries(leg, sr.metric)).filter((p) => Number.isFinite(p.value) && (sr.mode === "spread" || p.value > 0))); } catch { /* skip leg */ }
    }
    out.set(judgeSeriesKey(sr), { series: sr, closes: m });
  }
  return out;
}

/** Definitions of catalog and built judges, when the specs use any. */
export function extraJudgesFor(specs: JudgeSpec[]) {
  return specs.some((s) => s.id.startsWith(CATALOG_JUDGE_PREFIX) || s.id.startsWith(PIPE_JUDGE_PREFIX)) ? { ...catalogJudges(), ...pipeJudgesFor(specs) } : undefined;
}

export async function runPairRankOrder(legs: string[], cfg: PairRankRunCfg, savedSpecs: JudgeSpec[], pairing?: Pairing, alertGroups?: PairRankAlertGroup[], opts: { detail?: boolean; calls?: number } = {}): Promise<PairRankOrderResult> {
  const spread = cfg.basisMode === "spread";
  // Builder judges re-derive their series for this run, exactly as the page does.
  const specs = resolvePipeSpecs(savedSpecs, cfg.basis, spread ? "spread" : "ratio");
  // Ladder (L4): one tournament per rung, combined top-down — same kernel as the page.
  const lad: LadderCfg | null = cfg.ladder && sortRungs(cfg.ladder.rungs).length >= 2 ? { ...cfg.ladder, rungs: sortRungs(cfg.ladder.rungs) } : null;
  const rungs: Frequency[] = lad ? lad.rungs : [cfg.freq ?? "daily"];
  const needH = rungs.includes("hourly"), needD = rungs.some((f) => f !== "hourly");
  if (needH && !hourlyBasisOk(cfg.basis)) throw new Error(HOURLY_BASIS_NOTE);
  const load = async (freq: Frequency) => {
    // A few at a time; the Map keeps leg order so the ranking can't move.
    const got: (TimeValue[] | null)[] = new Array(legs.length).fill(null);
    let next = 0;
    await Promise.all(Array.from({ length: Math.min(6, legs.length) }, async () => {
      while (next < legs.length) {
        const i = next++;
        try { got[i] = await loadPairSeries(legs[i], cfg.basis, spread ? "spread" : "ratio", freq); } catch { /* skip leg */ }
      }
    }));
    const m = new Map<string, TimeValue[]>();
    legs.forEach((leg, i) => { if (got[i]) m.set(leg, got[i]!); });
    return m;
  };
  // D / W / M rungs read the daily feed (W / M collapse in the kernel); the H rung reads 60m bars.
  const closesD = needD ? await load("daily") : null;
  const closesH = needH ? await load("hourly") : null;
  const closes = closesD ?? closesH!;
  // Judges with their own series (plan C0): one closes map per distinct (metric, mode), across every rung's judges.
  const allSpecs = rungs.flatMap((f) => rungSpecs(lad, f, specs));
  const extraCloses = await loadJudgeSeries(legs, allSpecs, cfg.basis);
  const withHistory = legs.filter((l) => (!closesD || (closesD.get(l)?.length ?? 0) >= cfg.minBars) && (!closesH || (closesH.get(l)?.length ?? 0) >= cfg.minBars));
  const dropped = legs.filter((l) => !withHistory.includes(l));
  // Same group discipline as the page's run: one tournament per group
  // (all-pairs = one group over every leg), re-partitioned after the history
  // filter so a dropped name cannot keep its group alive.
  const within = pairing?.mode === "within" && !!alertGroups?.length;
  let usable: string[]; let groups: PairGroup[];
  if (within) {
    const labelOf = new Map<string, string>(); for (const g of alertGroups!) for (const t of g.legs) labelOf.set(t, g.label);
    const minGroup = (pairing as { minGroup: number }).minGroup;
    const pre = partitionLegs(withHistory, (t) => labelOf.get(t) ?? "", minGroup);
    usable = pre.groups.flatMap((g) => g.idx.map((i) => withHistory[i])).sort();
    groups = partitionLegs(usable, (t) => labelOf.get(t) ?? "", minGroup).groups;
    if (!groups.length) throw new Error(`No group has ≥${minGroup} names with ≥${cfg.minBars} bars of "${cfg.basis}".`);
  } else {
    usable = withHistory;
    if (usable.length < 3) throw new Error(`Only ${usable.length} leg(s) have ≥${cfg.minBars} bars of "${cfg.basis}". Pick another basis or lower Min bars.`);
    groups = [{ label: "", idx: usable.map((_, i) => i) }];
  }
  const n = usable.length;
  const extra = extraJudgesFor(allSpecs);
  const effConfMin = within ? Math.max(cfg.confMin, WITHIN_CONF_MIN) : cfg.confMin;
  const today = new Date().toISOString().slice(0, 10);
  const panelsD = closesD ? groups.map((g) => buildPanel(g.idx.map((i) => usable[i]), closesD, !spread)) : null;
  const panelsH = closesH ? groups.map((g) => buildPanel(g.idx.map((i) => usable[i]), closesH, !spread)) : null;
  const matrices = rungs.map((f) => {
    const rs = rungSpecs(lad, f, specs);
    const parts = groups.map((g, gi) => {
      const panel = (f === "hourly" ? panelsH! : panelsD!)[gi]; const ng = g.idx.length;
      const gl = g.idx.map((i) => usable[i]);
      const extraPanels = extraCloses.size ? extraPanelsFor(gl, panel.dates, extraCloses) : undefined;
      return { idx: g.idx, chunks: [scorePairChunk({ dates: panel.dates, series: panel.series, panels: extraPanels, specs: rs, start: 0, end: pairCount(ng), n: ng, minBars: cfg.minBars, freq: f, partial: cfg.partial, today, combine: cfg.combine }, extra)] };
    });
    const st = stitchGroupChunks(n, rs.length, parts);
    if (cfg.combine?.rule === "rankMean") setMatrixFromPairs(st.m, rankMeanFromParts(st.parts, pairCount(n), rs, extra));
    return st.m;
  });
  const ladRes = lad ? combineRungs(matrices, lad.rule, cfg.tau, effConfMin) : null;
  const m = ladRes ? ladRes.m : matrices[0];
  let aligned: Record<string, number> | undefined;
  if (ladRes) {
    aligned = {};
    for (let i = 0; i < n; i++) { let sum = 0, cnt = 0; for (let j = 0; j < n; j++) { if (i === j) continue; const a = ladRes.align[i * n + j]; if (a > 0) { sum += a; cnt++; } } if (cnt) aligned[usable[i]] = sum / cnt; }
  }
  const all = (await loadServerPref<Record<string, Override[]>>(PAIR_RANK_OVERRIDES_KEY)) ?? {};
  const overrides = all[`${scopeHash(legs, pairingKey(within ? pairing : undefined))}:${judgeHash(specs, rungs[0], basisKey(cfg.basis, spread ? "spread" : "ratio"), cfg.minBars, cfg.combine, lad, cfg.partial)}`] ?? [];
  const matrix = applyOverrides(m, usable, overrides);
  const lastDate = [...(panelsD ?? []), ...(panelsH ?? [])].reduce((d, p) => { const x = p.dates[p.dates.length - 1] ?? ""; return x > d ? x : d; }, "");
  const meta = { dropped, lastDate, ...(ladRes ? { aligned, rungCount: rungs.length } : {}), ...(opts.detail ? { detail: detailOf(matrix, within ? groups : undefined, usable, cfg, effConfMin, opts.calls ?? 50) } : {}) };
  if (within) {
    const ga = aggregateGrouped(matrix, groups, usable, cfg.aggregation, cfg.tau, effConfMin);
    return {
      order: ga.order.map((i) => usable[i]), scores: ga.order.map((i) => ga.scores[i]), ...meta,
      groups: groups.map((g, gi) => ({ label: g.label, order: ga.groupOrders[gi].map((i) => usable[i]), scores: ga.groupOrders[gi].map((i) => ga.scores[i]) })),
    };
  }
  const scores = aggregate(matrix, cfg.aggregation, cfg.tau, cfg.confMin);
  const orderIdx = orderByScore(scores, usable);
  return { order: orderIdx.map((i) => usable[i]), scores: orderIdx.map((i) => scores[i]), ...meta };
}

/** The page's derived numbers for a run's matrix, as pages/PairRank.tsx computes them (`deriveResult` with the run's
 *  aggregation, neutral band and confidence floor, its rows' wins, losses and neutral pairs). */
function detailOf(matrix: Parameters<typeof deriveResult>[0], groups: PairGroup[] | undefined, legs: string[], cfg: PairRankRunCfg, confMin: number, callCap: number): PairRankDetail {
  const census = (m: Parameters<typeof deriveResult>[0]) => triangleCensus(m, cfg.tau, confMin, 1);
  const d = deriveResult(matrix, groups, legs, cfg.aggregation, cfg.tau, confMin, census);
  const sizeOf = new Map((d.groupInfo ?? []).map((g) => [g.label, g.size]));
  const rows = d.order.map((idx, r) => {
    const st = d.stats[idx];
    const group = groups ? d.groupOfIdx[idx] : "";
    const groupSize = groups ? (sizeOf.get(group) ?? 0) : legs.length;
    return {
      t: legs[idx], place: groups ? d.groupRank[idx] : r + 1, score: st.score, wins: st.wins, losses: st.losses,
      // Within mode: cross-group cells are "no pair", so neutral = group-mates not decided.
      neutral: groups ? Math.max(0, groupSize - 1 - st.wins - st.losses) : st.neutral,
      margin: st.avgMargin, agree: st.decided ? st.agreement : null,
      best: st.bestPair === null ? null : legs[st.bestPair], worst: st.worstPair === null ? null : legs[st.worstPair],
      group, groupSize, pooled: groups ? d.pooledRank[idx] : null,
    };
  });
  return {
    rows, calls: d.calls.slice(0, callCap).map((c) => ({ a: legs[c.i], b: legs[c.j], s: c.s })),
    groups: d.groupInfo, consistency: groups ? null : census(matrix).consistency, decidedPairs: d.decidedPairs, neutralPairs: d.neutralPairs,
  };
}
