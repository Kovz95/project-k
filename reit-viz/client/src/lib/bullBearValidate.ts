// Bull / bear validation (docs/bull-bear-multiple-plan.md B3). Pure — runs in
// workers/bullBear.worker.ts. Two questions, both walk-forward and point-in-time:
//   1. Calibration: did the q_lo–q_hi bands hold ~(1 − 2·q_lo) of what happened next?
//      Per anchor, the blend, and the blend per group (sub-industry).
//   2. Does Skew rank forward returns? The point-in-time Skew of every name on every
//      rebalance date goes through the app's Validate harness (lib/rankValidate: IC,
//      Newey-West t, quintiles, long-short). Control: the same test on plain
//      cheapness (lower own-history percentile = better) — does Skew add anything
//      beyond "cheap vs its own history"?
import { buildContext, walkForward, type BBMeta, type BBSettings, type BBTickerInput, type CalibKey, type CalibStat, type RateSeries } from "./bullBearMultiple";
import { buildRankPanel, runRankValidate, type RankValidateResult, type TimeValueLike } from "./rankValidate";

export const BB_RV_HORIZONS = [63, 126, 252];

export interface BBValidateInput {
  inputs: BBTickerInput[];
  metas: BBMeta[];
  rates: RateSeries | null;
  settings: BBSettings;
  subjects: string[];
  /** ticker → group label for the per-group calibration (e.g. sub-industry). */
  groups?: Record<string, string>;
  every?: number;
}

/** What the page shows (and persists) — the harness results minus their per-date bulk. */
export type BBRvSummary = Pick<RankValidateResult, "horizons" | "labels" | "summaries" | "buckets" | "nNames"> & { rebalances: number; first: string; last: string };

export interface BBValidateResult {
  byKey: Record<CalibKey, CalibStat>;
  byGroup: Record<string, CalibStat>;
  dates: number;
  first: string;
  last: string;
  indep: number;
  samples: number;
  skew: BBRvSummary | null;
  cheap: BBRvSummary | null;
  qLo: number;
  /** Bear widening that would have put qLo of outcomes below the raw blended bear (walk-forward). */
  fittedBearWiden: number | null;
  /** The widening in force during this run. */
  bearWiden: number;
}

const slimRv = (r: RankValidateResult): BBRvSummary => ({
  horizons: r.horizons, labels: r.labels, summaries: r.summaries, buckets: r.buckets, nNames: r.nNames,
  rebalances: r.rows.length, first: r.rows[0]?.date ?? "", last: r.rows[r.rows.length - 1]?.date ?? "",
});

export function runBullBearValidation(p: BBValidateInput, onProgress?: (phase: string, done: number, total: number) => void): BBValidateResult {
  const ctx = buildContext(p.inputs, p.metas, p.rates, p.settings, p.subjects);
  const wf = walkForward(ctx, { every: p.every ?? 21, groups: p.groups, onProgress: (d, t) => onProgress?.("walk", d, t) });

  // Point-in-time values → the Validate harness (month-end rebalances, forward closes).
  const tickers = [...ctx.peerInfo.keys()];
  const closesBy: Record<string, TimeValueLike[]> = {};
  for (const t of tickers) {
    const inp = ctx.prepared.get(t)!.input;
    closesBy[t] = inp.dates.map((d, i) => ({ time: d, value: inp.close[i] }));
  }
  const skewBy: Record<string, Record<string, TimeValueLike[]>> = {};
  const pctBy: Record<string, Record<string, TimeValueLike[]>> = {};
  for (const sm of wf.samples) {
    (skewBy[sm.ticker] ??= { skew: [] }).skew.push({ time: sm.date, value: sm.skew });
    (pctBy[sm.ticker] ??= { pct: [] }).pct.push({ time: sm.date, value: sm.pct });
  }
  const ffill = Math.max(25, (p.every ?? 21) + 4);
  const run = (metric: string, valuesBy: Record<string, Record<string, TimeValueLike[]>>, dir: 1 | -1): BBRvSummary | null => {
    const panel = buildRankPanel(tickers, [metric], closesBy, valuesBy, [ffill]);
    if (panel.dates.length < 300) return null;
    const years = Math.max(1, Math.min(15, Math.floor((panel.dates.length - p.settings.minHistory) / 252)));
    try {
      return slimRv(runRankValidate(panel, { weights: [1], dirs: [dir], alpha: 1, tsWindow: 504, tsMinBars: 60, every: 1, years, nBuckets: 5, hitThreshold: 0, lambda: 0.1, minNames: Math.min(10, Math.max(5, Math.floor(tickers.length / 3))), horizons: BB_RV_HORIZONS }));
    } catch { return null; }
  };
  onProgress?.("rank", 0, 2);
  const skew = run("skew", skewBy, 1);
  onProgress?.("rank", 1, 2);
  const cheap = run("pct", pctBy, -1);
  onProgress?.("rank", 2, 2);
  return {
    byKey: wf.byKey, byGroup: wf.byGroup, dates: wf.dates.length, first: wf.dates[0] ?? "", last: wf.dates[wf.dates.length - 1] ?? "",
    indep: wf.indep, samples: wf.samples.length, skew, cheap, qLo: p.settings.qLo,
    fittedBearWiden: wf.fittedBearWiden, bearWiden: p.settings.bearWiden ?? 1,
  };
}
