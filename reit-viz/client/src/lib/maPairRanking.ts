// Universe-wide ranking of MA configs (e.g. "HMA20/EMA50") from an MA
// Crossover optimizer run. Each ticker row of the run carries EVERY config it
// tested (configs[].categories[] with a forward-return summary + composite
// score per signal category), so the ranking is a pure aggregation of the run:
// no recompute. Long and short are ranked separately (bull vs bear category of
// each config, picked by `sideCategory`).
//
// Persisted run rows are slimmed to each name's top configs, which would bias
// a ranking toward configs that already won somewhere — so the page computes
// this from the LIVE run and stores the (small) ranking itself for reloads.

export type RankSide = "long" | "short";

export interface MaPairRankRow {
  label: string;
  /** The config object the run used (signalType, maType, slowMaType, periods…). */
  config: any;
  side: RankSide;
  /** Names where this config produced at least one signal on this side. */
  names: number;
  /** Total signals across those names. */
  signals: number;
  avgScore: number;
  medianScore: number;
  /** Signal-weighted average forward return per horizon (sign as raw return). */
  avgReturn: Record<string, number>;
  /** Signal-weighted hit rate per horizon (0–1). */
  hitRate: Record<string, number>;
  /** Names for which this config is the single best on this side. */
  bestFor: number;
  /** One ticker where this config scored highest (for the Screen hand-off). */
  topTicker: string;
}

export interface MaPairRanking {
  createdAt: number;
  signalType: string;
  nNames: number;
  long: MaPairRankRow[];
  short: MaPairRankRow[];
}

export const RANK_HORIZONS = ["1M", "3M", "6M"] as const;

interface Acc {
  label: string;
  config: any;
  scores: number[];
  signals: number;
  retSum: Record<string, number>;
  retN: Record<string, number>;
  hitSum: Record<string, number>;
  bestFor: number;
  topTicker: string;
  topScore: number;
}

const median = (xs: number[]): number => {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

/** Aggregate every config across the run's ticker rows, per side. `keep` caps
 *  each side's list (sorted by average score) so the stored copy stays small. */
export function rankMaPairs(
  rows: any[],
  sideCategory: (cfg: any, side: RankSide) => any | null,
  opts: { signalType: string; keep?: number },
): MaPairRanking {
  const sides: Record<RankSide, Map<string, Acc>> = { long: new Map(), short: new Map() };
  let nNames = 0;
  for (const row of rows) {
    const cfgs: any[] = Array.isArray(row?.configs) ? row.configs : [];
    if (!cfgs.length) continue;
    nNames++;
    for (const side of ["long", "short"] as RankSide[]) {
      let bestLabel: string | null = null;
      let bestScore = -Infinity;
      for (const cfg of cfgs) {
        const cat = sideCategory(cfg, side);
        const count = cat?.summary?.count ?? 0;
        if (!cat || count <= 0) continue;
        const score = Number(cat.composite?.score) || 0;
        const label = String(cfg.configLabel);
        let a = sides[side].get(label);
        if (!a) {
          a = { label, config: cfg.config, scores: [], signals: 0, retSum: {}, retN: {}, hitSum: {}, bestFor: 0, topTicker: "", topScore: -Infinity };
          sides[side].set(label, a);
        }
        a.scores.push(score);
        a.signals += count;
        for (const h of RANK_HORIZONS) {
          const r = cat.summary.avgReturn?.[h];
          const hr = cat.summary.hitRate?.[h];
          if (Number.isFinite(r)) {
            a.retSum[h] = (a.retSum[h] ?? 0) + r * count;
            a.retN[h] = (a.retN[h] ?? 0) + count;
            if (Number.isFinite(hr)) a.hitSum[h] = (a.hitSum[h] ?? 0) + hr * count;
          }
        }
        if (score > a.topScore) { a.topScore = score; a.topTicker = String(row.ticker ?? ""); }
        if (score > bestScore) { bestScore = score; bestLabel = label; }
      }
      if (bestLabel) sides[side].get(bestLabel)!.bestFor++;
    }
  }
  const finish = (side: RankSide): MaPairRankRow[] =>
    [...sides[side].values()]
      .map((a) => {
        const avgReturn: Record<string, number> = {};
        const hitRate: Record<string, number> = {};
        for (const h of RANK_HORIZONS) {
          const n = a.retN[h] ?? 0;
          avgReturn[h] = n ? a.retSum[h] / n : NaN;
          hitRate[h] = n ? (a.hitSum[h] ?? 0) / n : NaN;
        }
        return {
          label: a.label, config: a.config, side, names: a.scores.length, signals: a.signals,
          avgScore: a.scores.reduce((x, y) => x + y, 0) / a.scores.length,
          medianScore: median(a.scores), avgReturn, hitRate, bestFor: a.bestFor, topTicker: a.topTicker,
        };
      })
      .sort((x, y) => y.avgScore - x.avgScore)
      .slice(0, opts.keep ?? Infinity);
  return { createdAt: Date.now(), signalType: opts.signalType, nNames, long: finish("long"), short: finish("short") };
}
