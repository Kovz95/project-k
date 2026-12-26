// Ranking › Validate: the tab's run (components/ranking/RankingValidate.tsx), moved out of the component as it stood
// so that the connector's run (server/alerts/pageRuns.ts, research-ranking) is the page's own code: the closes and
// metrics of the names in scope, the panel, and the walk forward (lib/rankValidate, in its worker or inline).
import { getMetricSeriesForTickers, getMetricSeries, type TimeValue } from "@/lib/dataService";
import { fundamentalInfo } from "@/lib/metricCatalog";
import { createSweepPool } from "@/lib/sweepPool";
import {
  buildRankPanel, runRankValidate, DEFAULT_RV_CFG,
  type RankValidateCfg, type RankValidateResult, type RankValidatePayload,
} from "@/lib/rankValidate";
import { resolveDir } from "@/lib/rankingEngine";
import type { FitWeightsResult } from "@/lib/pairRankStats";

import { DEFAULT_VAL_CFG, type ValCfg } from "@/lib/rankingValidateDefaults";
export { DEFAULT_VAL_CFG, type ValCfg };
/** Batch-series takes ≤ 12 metrics per request. */
export const BATCH_METRICS = 12;
export const FFILL_MARKET = 21, FFILL_FUNDAMENTAL = 378;

export interface RunMeta { n: number; dropped: number; scopeLabel: string; ms: number; metrics: string[]; weights: number[]; dirs: Array<1 | -1> }

/** The weights and signs the tab sends: a metric's weight, 1 when unset; its direction (`resolveDir`). */
export const validateWeights = (metrics: string[], weights: Record<string, number>) => metrics.map((m) => (weights[m] !== undefined ? weights[m] : 1));
export const validateDirs = (metrics: string[], dirs: Record<string, number>) => metrics.map((m) => resolveDir(m, dirs));

/** The tab's test of the fitted weights: out of sample, t ≥ 2 and a positive IC. */
export const fitBeatsNoise = (f: FitWeightsResult | null | undefined) => !!f && (f.oosT ?? 0) >= 2 && (f.oosIc ?? 0) > 0;

/** What "Apply to Weights" sets: each fitted weight to two places (under 0.05 is 0), its sign times the run's. */
export function fittedWeights(f: FitWeightsResult, meta: Pick<RunMeta, "metrics" | "dirs">): { w: Record<string, number>; d: Record<string, number> } {
  const w: Record<string, number> = {}; const d: Record<string, number> = {};
  meta.metrics.forEach((m, k) => { const pw = Math.round(f.weights[k] * 100) / 100; w[m] = pw < 0.05 ? 0 : pw; d[m] = f.signs[k] * meta.dirs[k]; });
  return { w, d };
}

/** Why the tab won't run, or null. */
export function validateRefusal(metrics: string[], tickers: string[]): string | null {
  if (metrics.length === 0) return "Pick at least one metric.";
  if (tickers.length < DEFAULT_RV_CFG.minNames) return `Need at least ${DEFAULT_RV_CFG.minNames} names in scope.`;
  return null;
}

/** The tab's Run: null when cancelled, else the walk forward, what it ran on, and a note on members with no history.
 *  Throws what the tab shows as its note. */
export async function runRankingValidate(a: {
  tickers: string[]; metrics: string[]; weightsArr: number[]; dirsArr: Array<1 | -1>; c: ValCfg;
  scopeLevel: { key: string; fullLabel: string } | undefined; groupOf: (ticker: string, levelKey: string) => string | undefined;
}, io: { progress: (s: string) => void; isCancelled: () => boolean }): Promise<{ result: RankValidateResult; meta: RunMeta; note: string | null } | null> {
  const { tickers, metrics, weightsArr, dirsArr, c, scopeLevel, groupOf } = a;
  const t0 = performance.now();
  io.progress(`loading ${metrics.length} metric${metrics.length === 1 ? "" : "s"} + closes for ${tickers.length} names…`);
  const closesBy: Record<string, TimeValue[]> = {};
  const valuesBy: Record<string, Record<string, TimeValue[]>> = {};
  for (const t of tickers) valuesBy[t] = {};
  const closeBatch = await getMetricSeriesForTickers(tickers, ["close"]);
  for (const t of tickers) closesBy[t] = closeBatch[t]?.close ?? [];
  // Closes are stored per ticker; if the batch did not carry them, fall back one by one.
  if (tickers.every((t) => !closesBy[t].length)) {
    let i = 0;
    await Promise.all(Array.from({ length: 8 }, async () => { for (;;) { const k = i++; if (k >= tickers.length || io.isCancelled()) return; closesBy[tickers[k]] = await getMetricSeries(tickers[k], "close").catch(() => [] as TimeValue[]); io.progress(`loading closes ${k + 1}/${tickers.length}…`); } }));
  }
  if (io.isCancelled()) return null;
  for (let i = 0; i < metrics.length; i += BATCH_METRICS) {
    const chunk = metrics.slice(i, i + BATCH_METRICS);
    const got = await getMetricSeriesForTickers(tickers, chunk);
    for (const t of tickers) for (const m of chunk) valuesBy[t][m] = got[t]?.[m] ?? [];
    io.progress(`loading metrics ${Math.min(i + BATCH_METRICS, metrics.length)}/${metrics.length}…`);
    if (io.isCancelled()) return null;
  }
  const withCloses = tickers.filter((t) => closesBy[t].length >= 252);
  if (withCloses.length < DEFAULT_RV_CFG.minNames) throw new Error(`Only ${withCloses.length} name(s) have a year of closes.`);
  const ffill = metrics.map((m) => (fundamentalInfo(m) ? FFILL_FUNDAMENTAL : FFILL_MARKET));
  const panel = buildRankPanel(withCloses, metrics, closesBy, valuesBy, ffill);
  const empty = metrics.filter((_, k) => panel.values[k].every((row) => row.every((v) => !Number.isFinite(v))));
  if (empty.length === metrics.length) throw new Error(`No history for ${empty.join(", ")} on these names.`);
  let groups: number[] | undefined;
  let scopeLabel = "universe";
  if (scopeLevel) {
    const ids = new Map<string, number>();
    groups = withCloses.map((t) => { const g = groupOf(t, scopeLevel.key); if (!g) return -1; if (!ids.has(g)) ids.set(g, ids.size); return ids.get(g)!; });
    scopeLabel = `within ${scopeLevel.fullLabel} (${ids.size} group${ids.size === 1 ? "" : "s"})`;
  }
  const kcfg: RankValidateCfg = {
    ...DEFAULT_RV_CFG, weights: weightsArr, dirs: dirsArr, alpha: c.alpha, tsWindow: c.tsWindow, tsMinBars: DEFAULT_RV_CFG.tsMinBars,
    groups, every: c.cadence === "weekly" ? 1 : c.every, years: c.years, nBuckets: c.nBuckets, hitThreshold: c.hitThreshold, lambda: c.lambda,
    ...(c.cadence === "weekly" ? { cadence: "weekly" as const } : {}),
  };
  io.progress("walking forward…");
  const pool = createSweepPool(() => new Worker(new URL("../workers/rankValidate.worker.ts", import.meta.url), { type: "module" }), 1);
  let res: RankValidateResult | null = null;
  try {
    const payload: RankValidatePayload = { panel, cfg: kcfg };
    res = await pool.run<RankValidateResult>({ type: "validate", payload }, async () => runRankValidate(panel, kcfg), (msg) => { if (typeof msg?.done === "number") io.progress(`walking forward ${msg.done}/${msg.total}…`); });
  } finally { pool.terminate(); }
  if (io.isCancelled() || !res) return null;
  if (!res.rows.length) throw new Error("No rebalance date had enough scoreable names — widen the scope or shorten the horizon.");
  return {
    result: res,
    meta: { n: withCloses.length, dropped: tickers.length - withCloses.length, scopeLabel, ms: Math.round(performance.now() - t0), metrics: metrics.slice(), weights: weightsArr.slice(), dirs: dirsArr.slice() },
    note: empty.length ? `No history for ${empty.join(", ")} — those members abstained.` : null,
  };
}
