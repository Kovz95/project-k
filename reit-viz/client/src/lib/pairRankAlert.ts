// Pair Rank — the page's run (pages/PairRank.tsx `run` + its `derived` memo)
// as one inline function for the nightly alert (server/alerts/adapters.ts):
// load closes → usable legs → panel → pairwise verdicts (one chunk instead of
// worker chunks; the kernel is the same scorePairChunk) → the user's saved
// manual overrides → aggregate → order.
import { getMetricSeries, type TimeValue } from "@/lib/dataService";
import { loadServerPref } from "@/lib/serverPrefs";
import { catalogJudges, CATALOG_JUDGE_PREFIX } from "@/lib/pairRankCatalog";
import {
  buildPanel, pairCount, scorePairChunk, assembleMatrix, applyOverrides, aggregate, orderByScore, judgeHash, scopeHash,
  type JudgeSpec, type Frequency, type Aggregation, type Override,
} from "@/lib/pairRank";

/** Same key the page syncs overrides under (scope hash : judge hash → overrides). */
export const PAIR_RANK_OVERRIDES_KEY = "reit-viz:pair-rank:overrides";

export interface PairRankRunCfg {
  aggregation: Aggregation; tau: number; confMin: number; freq: Frequency; basis: string; minBars: number;
}

export async function runPairRankOrder(legs: string[], cfg: PairRankRunCfg, specs: JudgeSpec[]): Promise<{ order: string[]; scores: number[]; dropped: string[]; lastDate: string }> {
  const closes = new Map<string, TimeValue[]>();
  for (const leg of legs) {
    try { closes.set(leg, (await getMetricSeries(leg, cfg.basis)).filter((p) => Number.isFinite(p.value) && p.value > 0)); } catch { /* skip leg */ }
  }
  const usable = legs.filter((l) => (closes.get(l)?.length ?? 0) >= cfg.minBars);
  const dropped = legs.filter((l) => !usable.includes(l));
  if (usable.length < 3) throw new Error(`Only ${usable.length} leg(s) have ≥${cfg.minBars} bars of "${cfg.basis}". Pick another basis or lower Min bars.`);
  const panel = buildPanel(usable, closes);
  const n = usable.length;
  const P = pairCount(n);
  const extra = specs.some((s) => s.id.startsWith(CATALOG_JUDGE_PREFIX)) ? catalogJudges() : undefined;
  const chunk = scorePairChunk({ dates: panel.dates, series: panel.series, specs, start: 0, end: P, n, minBars: cfg.minBars, freq: cfg.freq }, extra);
  const m = assembleMatrix(n, [chunk]);
  const all = (await loadServerPref<Record<string, Override[]>>(PAIR_RANK_OVERRIDES_KEY)) ?? {};
  const overrides = all[`${scopeHash(legs)}:${judgeHash(specs, cfg.freq, cfg.basis, cfg.minBars)}`] ?? [];
  const matrix = applyOverrides(m, usable, overrides);
  const scores = aggregate(matrix, cfg.aggregation, cfg.tau, cfg.confMin);
  const orderIdx = orderByScore(scores, usable);
  return { order: orderIdx.map((i) => usable[i]), scores: orderIdx.map((i) => scores[i]), dropped, lastDate: panel.dates[panel.dates.length - 1] ?? "" };
}
