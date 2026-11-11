// Analogs › Rank the group. Every name in a scope gets the page's conditions
// matched around ITS OWN current readings ("near its RSI today", "within 10
// percentile points of its own history"), its own past matches are found, and
// the names are ranked by what followed those matches. Same engine as the
// single-stock study (lib/analogEngine.runAnalogs), so a row equals running
// the page on that name.
//
// Validate rebuilds the ranking at past month-ends from the bars up to each date
// only and measures it against the next h bars (lib/rankValidate), next to a
// drift control: ranking by each name's ordinary-day return up to the date. If
// analogs don't beat drift, they add nothing over "what went up keeps going up".
// Pure and worker-safe.
import type { OhlcBar } from "@/lib/indicators";
import { runAnalogs, THIN_N, type AnalogCondition } from "@/lib/analogEngine";
import { MEASURE_BY_ID } from "@/lib/analogMeasures";
import { runRankValidate, rebalanceIndices, DEFAULT_RV_CFG, type RankPanel, type RankValidateResult } from "@/lib/rankValidate";

export interface RankName { id: string; label: string; bars: OhlcBar[]; prices: number[] }
export type RankBy = "vsNormal" | "median" | "mean" | "hit" | "t";
export const RANK_BY: Array<{ v: RankBy; label: string; hint: string }> = [
  { v: "vsNormal", label: "Edge vs normal", hint: "Mean return after its matches minus the stock's own every-day mean over the same horizon." },
  { v: "median", label: "Median after", hint: "Median return after its matches." },
  { v: "mean", label: "Mean after", hint: "Mean return after its matches." },
  { v: "hit", label: "Hit %", hint: "Share of its matches followed by a gain." },
  { v: "t", label: "t-stat", hint: "Mean minus normal, in standard errors." },
];

export interface RankHorizon { h: number; n: number; median: number | null; mean: number | null; hit: number | null; vsNormal: number | null; t: number | null; normal: number | null }
export interface AnalogRankRow {
  id: string;
  label: string;
  asOf: string;
  /** Today's reading per condition (in the page's order). */
  readings: Array<number | null>;
  matchedDays: number;
  episodes: number;
  horizons: RankHorizon[];
}

/** Conditions a rank run can use: everything priced on the name's own bars
 *  (macro / workbook-metric conditions need per-name feeds and are left out). */
export function rankableConditions(conds: AnalogCondition[]): AnalogCondition[] {
  return conds.filter((c) => { const m = MEASURE_BY_ID.get(c.measure); return !!m && !m.external; });
}

export function rankName(name: RankName, conditions: AnalogCondition[], horizons: number[], gap = 3): AnalogRankRow | null {
  if (name.bars.length < 300 || !conditions.length) return null;
  const res = runAnalogs({ bars: name.bars, prices: name.prices, conditions, horizons, mergeGap: gap, trials: 0 });
  const head = res.sets.find((s) => s.kind === "together");
  const normal = res.sets.find((s) => s.kind === "normal");
  if (!head) return null;
  return {
    id: name.id, label: name.label, asOf: res.asOf,
    readings: res.readings.map((r) => r.today),
    matchedDays: head.matchedDays, episodes: head.episodes,
    horizons: head.rows.map((r, k) => ({ h: r.h, n: r.n, median: r.median, mean: r.mean, hit: r.hit, vsNormal: r.vsNormal, t: r.t, normal: normal?.rows[k]?.mean ?? null })),
  };
}

export function scoreOf(row: AnalogRankRow, hIdx: number, by: RankBy, minN = THIN_N): number | null {
  const r = row.horizons[hIdx];
  if (!r || r.n < minN) return null;
  const v = r[by];
  return v == null || !Number.isFinite(v) ? null : v;
}

// ── Validate ────────────────────────────────────────────────────────────────
export interface AnalogRankValidateCfg { h: number; years: number; every: number; by: RankBy; minN: number; gap?: number }
export interface AnalogRankValidateResult { real: RankValidateResult; drift: RankValidateResult; dates: number; names: number; ms: number }

/** Last index with time ≤ date (bars sorted). */
function lastAtOrBefore(bars: OhlcBar[], date: string): number {
  let lo = 0, hi = bars.length - 1, best = -1;
  while (lo <= hi) { const mid = (lo + hi) >> 1; if (String(bars[mid].time) <= date) { best = mid; lo = mid + 1; } else hi = mid - 1; }
  return best;
}

/** The walk-forward's inputs: the union date axis, prices on it, and the analog /
 *  drift score of every name at each rebalance date (NaN elsewhere), each built
 *  from that name's bars up to the date only. */
export function analogScorePanels(names: RankName[], conditions: AnalogCondition[], cfg: AnalogRankValidateCfg, onProgress?: (done: number, total: number) => void) {
  const dateSet = new Set<string>(); for (const n of names) for (const b of n.bars) dateSet.add(String(b.time));
  const dates = [...dateSet].sort(); const T = dates.length;
  const idx = new Map(dates.map((d, i) => [d, i] as [string, number]));
  const closes = names.map((n) => { const row = new Float64Array(T).fill(NaN); n.bars.forEach((b, i) => { const k = idx.get(String(b.time)); if (k !== undefined && n.prices[i] > 0) row[k] = n.prices[i]; }); return row; });
  // Leave room for the first rebalance to have a history of finished analog horizons.
  const ends = rebalanceIndices(dates, cfg.every, cfg.years, 252 + cfg.h, cfg.h);
  const real = names.map(() => new Float64Array(T).fill(NaN));
  const drift = names.map(() => new Float64Array(T).fill(NaN));
  ends.forEach((e, di) => {
    const date = dates[e];
    names.forEach((n, ni) => {
      const k = lastAtOrBefore(n.bars, date);
      if (k < 300 || String(n.bars[k].time) !== date) return; // no bar on the rebalance date
      const res = runAnalogs({ bars: n.bars.slice(0, k + 1), prices: n.prices.slice(0, k + 1), conditions, horizons: [cfg.h], mergeGap: cfg.gap ?? 3, trials: 0 });
      const head = res.sets.find((s) => s.kind === "together")?.rows[0];
      const norm = res.sets.find((s) => s.kind === "normal")?.rows[0];
      if (head && head.n >= cfg.minN) { const v = head[cfg.by]; if (v != null && Number.isFinite(v)) real[ni][e] = v; }
      if (norm?.mean != null && Number.isFinite(norm.mean)) drift[ni][e] = norm.mean;
    });
    onProgress?.(di + 1, ends.length);
  });
  return { dates, closes, ends, real, drift };
}

export function validateAnalogRank(names: RankName[], conditions: AnalogCondition[], cfg: AnalogRankValidateCfg, onProgress?: (done: number, total: number) => void): AnalogRankValidateResult {
  const t0 = Date.now();
  const { dates, closes, ends, real, drift } = analogScorePanels(names, conditions, cfg, onProgress);
  const run = (vals: Float64Array[], label: string) => {
    const panel: RankPanel = { tickers: names.map((n) => n.label), dates, closes, metrics: [label], values: [vals] };
    return runRankValidate(panel, { ...DEFAULT_RV_CFG, weights: [1], dirs: [1], alpha: 1, every: cfg.every, years: cfg.years, horizons: [cfg.h], nBuckets: 5, minNames: 5 });
  };
  return { real: run(real, "Analog score"), drift: run(drift, "Drift (normal-day mean)"), dates: ends.length, names: names.length, ms: Date.now() - t0 };
}
