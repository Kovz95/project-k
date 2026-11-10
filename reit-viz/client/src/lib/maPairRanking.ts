// Universe-wide ranking of optimizer configs (e.g. "HMA20/EMA50", "RSI 14 ·
// 30/70") from a universe run. Each ticker row of a run carries every config
// it tested with a forward-return summary + score per side, so the ranking is
// a pure aggregation of the run: no recompute. Long and short are ranked
// separately.
//
// The core (rankConfigs) is optimizer-agnostic: each page passes an
// `extract(row)` adapter that turns one ticker row into per-config, per-side
// entries. rankMaPairs is MA Crossover's adapter.
//
// Persisted run rows are slimmed to each name's top configs, which would bias
// a ranking toward configs that already won somewhere — so pages compute this
// from the LIVE run at completion and store the (small) ranking itself.

export type RankSide = "long" | "short";

export interface MaPairRankRow {
  label: string;
  /** The config object the run used (page-specific). */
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
  /** One ticker where this config scored highest (for Screen hand-offs). */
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

/** One config's result on one side for one ticker (what an adapter yields). */
export interface RankEntry {
  label: string;
  config: any;
  side: RankSide;
  /** The per-name score the optimizer ranks by (higher = better). */
  score: number;
  /** Signals on this side (entries with count ≤ 0 are ignored). */
  count: number;
  /** Per-horizon average forward return (raw sign) and hit rate (0–1); missing horizons are skipped. */
  avgReturn?: Record<string, number | null | undefined>;
  hitRate?: Record<string, number | null | undefined>;
}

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

/** Aggregate every config across a run's ticker rows, per side. `extract`
 *  turns one row into entries; rows yielding nothing don't count as names.
 *  `keep` caps each side's list (by average score) so stored copies stay small. */
export function rankConfigs(
  rows: any[],
  extract: (row: any) => RankEntry[],
  opts: { signalType: string; keep?: number; tickerOf?: (row: any) => string },
): MaPairRanking {
  const sides: Record<RankSide, Map<string, Acc>> = { long: new Map(), short: new Map() };
  const tickerOf = opts.tickerOf ?? ((r: any) => String(r?.ticker ?? ""));
  let nNames = 0;
  for (const row of rows) {
    let entries: RankEntry[];
    try { entries = extract(row) ?? []; } catch { entries = []; }
    entries = entries.filter((e) => e && e.count > 0 && Number.isFinite(e.score));
    if (!entries.length) continue;
    nNames++;
    const best: Record<RankSide, { label: string | null; score: number }> = { long: { label: null, score: -Infinity }, short: { label: null, score: -Infinity } };
    for (const e of entries) {
      const label = String(e.label);
      let a = sides[e.side].get(label);
      if (!a) {
        a = { label, config: e.config, scores: [], signals: 0, retSum: {}, retN: {}, hitSum: {}, bestFor: 0, topTicker: "", topScore: -Infinity };
        sides[e.side].set(label, a);
      }
      a.scores.push(e.score);
      a.signals += e.count;
      for (const h of RANK_HORIZONS) {
        const r = e.avgReturn?.[h];
        const hr = e.hitRate?.[h];
        if (typeof r === "number" && Number.isFinite(r)) {
          a.retSum[h] = (a.retSum[h] ?? 0) + r * e.count;
          a.retN[h] = (a.retN[h] ?? 0) + e.count;
          if (typeof hr === "number" && Number.isFinite(hr)) a.hitSum[h] = (a.hitSum[h] ?? 0) + hr * e.count;
        }
      }
      if (e.score > a.topScore) { a.topScore = e.score; a.topTicker = tickerOf(row); }
      if (e.score > best[e.side].score) best[e.side] = { label, score: e.score };
    }
    for (const side of ["long", "short"] as RankSide[]) {
      const l = best[side].label;
      if (l) sides[side].get(l)!.bestFor++;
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

/** Adapter for rows shaped `configs[].categories[]` (MA Crossover and others):
 *  `sideCategory` picks a config's long / short category. */
export function categoryEntries(
  row: any,
  sideCategory: (cfg: any, side: RankSide) => any | null,
): RankEntry[] {
  const out: RankEntry[] = [];
  for (const cfg of Array.isArray(row?.configs) ? row.configs : [])
    for (const side of ["long", "short"] as RankSide[]) {
      const cat = sideCategory(cfg, side);
      if (!cat) continue;
      out.push({
        label: String(cfg.configLabel), config: cfg.config, side,
        score: Number(cat.composite?.score) || 0, count: cat.summary?.count ?? 0,
        avgReturn: cat.summary?.avgReturn, hitRate: cat.summary?.hitRate,
      });
    }
  return out;
}

/** MA Crossover's ranking (configs[].categories[], long/short by category). */
export function rankMaPairs(
  rows: any[],
  sideCategory: (cfg: any, side: RankSide) => any | null,
  opts: { signalType: string; keep?: number },
): MaPairRanking {
  return rankConfigs(rows, (row) => categoryEntries(row, sideCategory), opts);
}
