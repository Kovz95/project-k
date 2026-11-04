// Pair Rank — the page's run (pages/PairRank.tsx `run` + its `derived` memo)
// as one inline function for the nightly alert (server/alerts/adapters.ts):
// load closes → usable legs → panel → pairwise verdicts (one chunk instead of
// worker chunks; the kernel is the same scorePairChunk) → the user's saved
// manual overrides → aggregate → order.
import { getMetricSeries, type TimeValue } from "@/lib/dataService";
import { loadPairSeries, hourlyBasisOk, HOURLY_BASIS_NOTE } from "@/lib/pairRankSeries";
import { loadServerPref } from "@/lib/serverPrefs";
import { catalogJudges, CATALOG_JUDGE_PREFIX } from "@/lib/pairRankCatalog";
import {
  buildPanel, pairCount, scorePairChunk, applyOverrides, aggregate, aggregateGrouped, orderByScore, judgeHash, scopeHash,
  partitionLegs, stitchGroupChunks, pairingKey, WITHIN_CONF_MIN, basisKey, distinctJudgeSeries, judgeSeriesKey, extraPanelsFor,
  rankMeanFromParts, setMatrixFromPairs,
  type JudgeSpec, type Frequency, type Aggregation, type Override, type Pairing, type PairGroup, type BasisMode, type JudgeSeries, type CombineCfg,
} from "@/lib/pairRank";

/** Same key the page syncs overrides under (scope hash : judge hash → overrides). */
export const PAIR_RANK_OVERRIDES_KEY = "reit-viz:pair-rank:overrides";

export interface PairRankRunCfg {
  aggregation: Aggregation; tau: number; confMin: number; freq: Frequency; basis: string; minBars: number;
  /** "spread" = x = A − B on raw values (additive metrics); default / absent = log ratio. */
  basisMode?: BasisMode;
  /** Combination rule (plan C3); absent = weighted mean. */
  combine?: CombineCfg;
}

/** A within-group alert stores its groups resolved at creation time (like `legs`). */
export interface PairRankAlertGroup { label: string; legs: string[] }

export interface PairRankOrderResult {
  order: string[]; scores: number[]; dropped: string[]; lastDate: string;
  /** Within-group run: one ranking per group (label order). */
  groups?: Array<{ label: string; order: string[]; scores: number[] }>;
}

export async function runPairRankOrder(legs: string[], cfg: PairRankRunCfg, specs: JudgeSpec[], pairing?: Pairing, alertGroups?: PairRankAlertGroup[]): Promise<PairRankOrderResult> {
  const spread = cfg.basisMode === "spread";
  if (cfg.freq === "hourly" && !hourlyBasisOk(cfg.basis)) throw new Error(HOURLY_BASIS_NOTE);
  const closes = new Map<string, TimeValue[]>();
  // Hourly specs read 60m price bars (lib/pairRankSeries); daily/weekly the metric series.
  for (const leg of legs) {
    try { closes.set(leg, await loadPairSeries(leg, cfg.basis, spread ? "spread" : "ratio", cfg.freq ?? "daily")); } catch { /* skip leg */ }
  }
  // Judges with their own series (plan C0): one closes map per distinct (metric, mode).
  const extraCloses = new Map<string, { series: JudgeSeries; closes: Map<string, TimeValue[]> }>();
  for (const sr of distinctJudgeSeries(specs)) {
    const m = new Map<string, TimeValue[]>();
    for (const leg of legs) {
      try { m.set(leg, (await getMetricSeries(leg, sr.metric)).filter((p) => Number.isFinite(p.value) && (sr.mode === "spread" || p.value > 0))); } catch { /* skip leg */ }
    }
    extraCloses.set(judgeSeriesKey(sr), { series: sr, closes: m });
  }
  const withHistory = legs.filter((l) => (closes.get(l)?.length ?? 0) >= cfg.minBars);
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
  const extra = specs.some((s) => s.id.startsWith(CATALOG_JUDGE_PREFIX)) ? catalogJudges() : undefined;
  const panels = groups.map((g) => buildPanel(g.idx.map((i) => usable[i]), closes, !spread));
  const parts = groups.map((g, gi) => {
    const panel = panels[gi]; const ng = g.idx.length;
    const gl = g.idx.map((i) => usable[i]);
    const extraPanels = extraCloses.size ? extraPanelsFor(gl, panel.dates, extraCloses) : undefined;
    return { idx: g.idx, chunks: [scorePairChunk({ dates: panel.dates, series: panel.series, panels: extraPanels, specs, start: 0, end: pairCount(ng), n: ng, minBars: cfg.minBars, freq: cfg.freq, combine: cfg.combine }, extra)] };
  });
  const st = stitchGroupChunks(n, specs.length, parts);
  const m = st.m;
  if (cfg.combine?.rule === "rankMean") setMatrixFromPairs(m, rankMeanFromParts(st.parts, pairCount(n), specs, extra));
  const all = (await loadServerPref<Record<string, Override[]>>(PAIR_RANK_OVERRIDES_KEY)) ?? {};
  const overrides = all[`${scopeHash(legs, pairingKey(within ? pairing : undefined))}:${judgeHash(specs, cfg.freq, basisKey(cfg.basis, spread ? "spread" : "ratio"), cfg.minBars, cfg.combine)}`] ?? [];
  const matrix = applyOverrides(m, usable, overrides);
  const lastDate = panels.reduce((d, p) => { const x = p.dates[p.dates.length - 1] ?? ""; return x > d ? x : d; }, "");
  if (within) {
    const ga = aggregateGrouped(matrix, groups, usable, cfg.aggregation, cfg.tau, Math.max(cfg.confMin, WITHIN_CONF_MIN));
    return {
      order: ga.order.map((i) => usable[i]), scores: ga.order.map((i) => ga.scores[i]), dropped, lastDate,
      groups: groups.map((g, gi) => ({ label: g.label, order: ga.groupOrders[gi].map((i) => usable[i]), scores: ga.groupOrders[gi].map((i) => ga.scores[i]) })),
    };
  }
  const scores = aggregate(matrix, cfg.aggregation, cfg.tau, cfg.confMin);
  const orderIdx = orderByScore(scores, usable);
  return { order: orderIdx.map((i) => usable[i]), scores: orderIdx.map((i) => scores[i]), dropped, lastDate };
}
