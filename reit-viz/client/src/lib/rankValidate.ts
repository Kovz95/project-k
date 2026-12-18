// Ranking › Validate — walk the Ranking composite forward through time.
//
// Pure kernel (no DOM, no dataService) shared by workers/rankValidate.worker.ts
// and the page's inline fallback. It consolidates the three retired validation
// pages (docs/ranking-validate-consolidation-plan.md):
//   · Relative Strength: cross-sectional z blended with a rolling time-series z
//     (`alpha`), universe or within-group scope, bucket / IC / equity loop;
//   · Factor Backtest: group-relative returns + the two-metric quadrant;
//   · Ridge Ranker: walk-forward ridge on the members → proposed weights.
//
// Scorer = the Ranking Weights contract: s_m = dir_m · (α·xsZ_m + (1−α)·tsZ_m),
// composite = Σ w·s / Σ w over the members with a score. HIGHER = better (the
// nightly alert's "top"); with α = 1 and universe scope the composite at a date
// equals lib/rankingEngine.compositeZAt over the same rows.
import { monthEndIndices, spearman, neweyWestT, fitMemberWeights, type FitRow, type FitWeightsResult } from "./pairRankStats";
import { barKey } from "@shared/barMode";

export const RV_HORIZONS = [21, 63, 126, 252];
export const RV_HORIZON_LABELS = ["1M", "3M", "6M", "12M"];
/** Weekly rebalance (frequency plan F3 low): short horizons that fit a weekly cadence. */
export const RV_WEEKLY_HORIZONS = [5, 10, 21, 63];
const RV_LABEL_OF: Record<number, string> = { 5: "1W", 10: "2W", 21: "1M", 63: "3M", 126: "6M", 252: "12M" };

/** Last trading day of each Monday-based week. */
export function weekEndIndices(dates: string[]): number[] {
  const out: number[] = [];
  for (let i = 0; i < dates.length; i++) if (i === dates.length - 1 || barKey(dates[i + 1].slice(0, 10), "weekly") !== barKey(dates[i].slice(0, 10), "weekly")) out.push(i);
  return out;
}
export const RV_Z_CLAMP = 5;

export interface TimeValueLike { time: string; value: number }

export interface RankPanel {
  tickers: string[];
  /** Common trading-date axis (every date with at least one finite close). */
  dates: string[];
  /** [ticker] close over dates; NaN where missing (never forward-filled). */
  closes: Float64Array[];
  metrics: string[];
  /** [metric][ticker] value over dates; NaN gaps, forward-filled up to ffill[m] bars. */
  values: Float64Array[][];
  /** Level-change outcome (docs/metric-expansion-plan.md §3.3): when set, `closes` are a
   *  metric's levels and the forward "return" is (b − a) × fwdLevel / 100, so the ×100
   *  displays read in the metric's change unit (bp, own units). Omitted = b / a − 1. */
  fwdLevel?: number;
}

export interface RankValidateCfg {
  /** Per metric (≥ 0). */
  weights: number[];
  /** Per metric: +1 higher is better, −1 lower is better. */
  dirs: Array<1 | -1>;
  /** Share of the cross-sectional z in each member (1 = pure XS, 0 = pure TS). */
  alpha: number;
  /** Rolling bars for the time-series z (0 = expanding). */
  tsWindow: number;
  tsMinBars: number;
  /** Per ticker group id (within-group z + group-demeaned returns); omit for universe. −1 = excluded. */
  groups?: number[];
  /** Rebalance every N month-ends (or N week-ends on a weekly cadence). */
  every: number;
  /** "weekly" = re-score at each week's last trading day (default horizons 1W / 2W / 1M / 3M). */
  cadence?: "monthly" | "weekly";
  /** How many years of rebalances (counted back from the latest usable month-end). */
  years: number;
  nBuckets: number;
  /** Return threshold for the bucket hit-rate (0 = positive). */
  hitThreshold: number;
  /** Ridge λ for the fitted weights. */
  lambda: number;
  /** Minimum scoreable names on a rebalance date. */
  minNames: number;
  horizons?: number[];
}

export const DEFAULT_RV_CFG: Omit<RankValidateCfg, "weights" | "dirs"> = {
  alpha: 1, tsWindow: 504, tsMinBars: 60, every: 1, years: 5, nBuckets: 5, hitThreshold: 0, lambda: 0.1, minNames: 5,
};

export interface RvHorizonSummary {
  h: number; label: string;
  /** Rebalance dates with an IC at this horizon. */
  n: number;
  icMean: number | null; icT: number | null; icHit: number | null;
  lsMean: number | null; lsT: number | null; lsHit: number | null;
}
export interface RvBucketStat { h: number; label: string; bucket: number; n: number; mean: number; median: number; hit: number }
export interface RvDateRow {
  date: string; idx: number; n: number;
  /** Per horizon. */
  ic: Array<number | null>; ls: Array<number | null>;
}
export interface RvMember { metric: string; weight: number; dir: 1 | -1; summaries: RvHorizonSummary[] }
export interface RvQuadrant {
  cells: Array<{ key: "both" | "m1" | "m2" | "neither"; label: string; h: number; hLabel: string; n: number; mean: number; hit: number }>;
  brMinusRest: Array<{ h: number; label: string; n: number; mean: number | null; t: number | null; hit: number | null }>;
}
export interface RankValidateResult {
  horizons: number[]; labels: string[];
  rows: RvDateRow[];
  summaries: RvHorizonSummary[];
  buckets: RvBucketStat[];
  /** Compounded long (bucket 1) / short (bucket n) / L−S over each rebalance period. */
  equity: Array<{ date: string; long: number; short: number; ls: number }>;
  byMember: RvMember[];
  fit: FitWeightsResult | null;
  quadrant: RvQuadrant | null;
  /** Composite under this scorer at the latest date with ≥ 50 % coverage. */
  latest: { date: string; scores: Array<{ ticker: string; score: number }> } | null;
  nNames: number;
  cfg: Omit<RankValidateCfg, "groups"> & { groups?: number };
}

// ─── Small math ──────────────────────────────────────────────────────────────

function mean(v: number[]): number { let s = 0; for (const x of v) s += x; return v.length ? s / v.length : NaN; }
function median(v: number[]): number {
  if (!v.length) return NaN;
  const s = [...v].sort((a, b) => a - b); const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}
function std(v: number[]): number {
  if (v.length < 2) return NaN;
  const m = mean(v); let s = 0; for (const x of v) s += (x - m) * (x - m);
  return Math.sqrt(s / (v.length - 1));
}
const clampZ = (z: number) => (z > RV_Z_CLAMP ? RV_Z_CLAMP : z < -RV_Z_CLAMP ? -RV_Z_CLAMP : z);

// ─── Panel construction ──────────────────────────────────────────────────────

/** Carry each finite value forward up to `maxBars` bars (in place). */
export function forwardFill(row: Float64Array, maxBars: number): void {
  let last = NaN, age = 0;
  for (let d = 0; d < row.length; d++) {
    const v = row[d];
    if (Number.isFinite(v)) { last = v; age = 0; }
    else if (Number.isFinite(last) && ++age <= maxBars) row[d] = last;
    else last = NaN;
  }
}

/**
 * Build the panel: date axis = union of all finite positive close dates; a
 * metric value dated off the axis becomes available on the NEXT axis date
 * (as-of, never earlier). `ffill[m]` caps the carry-forward per metric.
 */
export function buildRankPanel(
  tickers: string[], metrics: string[],
  closesBy: Record<string, TimeValueLike[]>, valuesBy: Record<string, Record<string, TimeValueLike[]>>,
  ffill: number[],
): RankPanel {
  const dateSet = new Set<string>();
  for (const t of tickers) for (const p of closesBy[t] ?? []) if (Number.isFinite(p.value) && p.value > 0) dateSet.add(p.time);
  const dates = [...dateSet].sort();
  const T = dates.length;
  const dateIdx = new Map<string, number>(dates.map((d, i) => [d, i]));
  // First axis index ≥ time (binary search) for off-axis stamps.
  const indexFor = (time: string): number => {
    const hit = dateIdx.get(time); if (hit !== undefined) return hit;
    let lo = 0, hi = T;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (dates[mid] < time) lo = mid + 1; else hi = mid; }
    return lo; // T when past the axis → dropped
  };
  const closes = tickers.map((t) => {
    const row = new Float64Array(T).fill(NaN);
    for (const p of closesBy[t] ?? []) if (Number.isFinite(p.value) && p.value > 0) row[dateIdx.get(p.time)!] = p.value;
    return row;
  });
  const values = metrics.map((m, mi) => tickers.map((t) => {
    const row = new Float64Array(T).fill(NaN);
    for (const p of valuesBy[t]?.[m] ?? []) {
      if (!Number.isFinite(p.value)) continue;
      const i = indexFor(p.time); if (i < T) row[i] = p.value;
    }
    forwardFill(row, ffill[mi] ?? 21);
    return row;
  }));
  return { tickers, dates, closes, metrics, values };
}

// ─── Scores ──────────────────────────────────────────────────────────────────

/**
 * Rolling time-series z of each value against the PREVIOUS `window` finite
 * values (expanding when window = 0), NaN until `minBars` are available.
 * Prefix sums over the finite subsequence — O(n).
 */
export function tsZRow(row: Float64Array, window: number, minBars: number): Float64Array {
  const out = new Float64Array(row.length).fill(NaN);
  const idx: number[] = []; for (let d = 0; d < row.length; d++) if (Number.isFinite(row[d])) idx.push(d);
  const n = idx.length;
  const ps = new Float64Array(n + 1), ps2 = new Float64Array(n + 1);
  for (let k = 0; k < n; k++) { const v = row[idx[k]]; ps[k + 1] = ps[k] + v; ps2[k + 1] = ps2[k] + v * v; }
  const need = Math.max(2, minBars);
  for (let k = 0; k < n; k++) {
    const from = window > 0 ? Math.max(0, k - window) : 0;
    const cnt = k - from;
    if (cnt < need) continue;
    const s1 = ps[k] - ps[from], s2 = ps2[k] - ps2[from];
    const mu = s1 / cnt;
    let varc = (s2 - cnt * mu * mu) / (cnt - 1);
    if (!(varc > 1e-18 * Math.max(1, mu * mu))) {
      // Cancellation guard: exact two-pass over the window.
      let acc = 0; for (let j = from; j < k; j++) { const e = row[idx[j]] - mu; acc += e * e; }
      varc = acc / (cnt - 1);
    }
    if (varc > 0) out[idx[k]] = clampZ((row[idx[k]] - mu) / Math.sqrt(varc));
  }
  return out;
}

/** Cross-sectional z of `vals` (NaN = missing), within `groups` when given (≥ 3 finite per group). */
export function xsZ(vals: number[], groups?: number[]): number[] {
  const n = vals.length; const out = new Array<number>(n).fill(NaN);
  const by = new Map<number, number[]>();
  for (let i = 0; i < n; i++) {
    if (!Number.isFinite(vals[i])) continue;
    const g = groups ? groups[i] : 0; if (g < 0) continue;
    (by.get(g) ?? by.set(g, []).get(g)!).push(i);
  }
  for (const members of by.values()) {
    if (members.length < 3) continue;
    const v = members.map((i) => vals[i]); const mu = mean(v), sd = std(v);
    for (const i of members) out[i] = sd > 0 ? clampZ((vals[i] - mu) / sd) : 0;
  }
  return out;
}

/** Per-member scores at date d: [metric][ticker], NaN when the member has nothing. */
export function memberScoresAt(panel: RankPanel, cfg: RankValidateCfg, tsZ: Float64Array[][] | null, d: number): number[][] {
  const n = panel.tickers.length;
  return panel.metrics.map((_, m) => {
    const raw = new Array<number>(n); for (let i = 0; i < n; i++) raw[i] = panel.values[m][i][d];
    const xs = cfg.alpha > 0 ? xsZ(raw, cfg.groups) : null;
    const dir = cfg.dirs[m] ?? 1;
    const out = new Array<number>(n).fill(NaN);
    for (let i = 0; i < n; i++) {
      if (cfg.groups && cfg.groups[i] < 0) continue;
      const x = xs ? xs[i] : NaN;
      const t = tsZ && cfg.alpha < 1 ? tsZ[m][i][d] : NaN;
      let s: number;
      if (Number.isFinite(x) && Number.isFinite(t)) s = cfg.alpha * x + (1 - cfg.alpha) * t;
      else if (Number.isFinite(x)) s = x;
      else if (Number.isFinite(t)) s = t;
      else continue;
      out[i] = dir * s;
    }
    return out;
  });
}

/** Composite = Σ w·s / Σ w over the members with a score (NaN when none / zero weight). */
export function compositeOf(members: number[][], weights: number[]): number[] {
  const n = members[0]?.length ?? 0; const out = new Array<number>(n).fill(NaN);
  for (let i = 0; i < n; i++) {
    let s = 0, w = 0, c = 0;
    for (let m = 0; m < members.length; m++) {
      const v = members[m][i]; const wm = weights[m] ?? 1;
      if (!Number.isFinite(v) || !(wm > 0)) continue;
      s += wm * v; w += wm; c++;
    }
    if (c > 0 && w > 0) out[i] = s / w;
  }
  return out;
}

/** Rebalance indices: every `every`-th month-end counted back from the latest usable one. */
export function rebalanceIndices(dates: string[], every: number, years: number, warm: number, minHorizon: number, cadence: "monthly" | "weekly" = "monthly"): number[] {
  const T = dates.length;
  const weekly = cadence === "weekly";
  const ends = (weekly ? weekEndIndices(dates) : monthEndIndices(dates)).filter((i) => i >= warm && i + minHorizon < T);
  const step = Math.max(1, Math.floor(every));
  const picked: number[] = [];
  for (let k = ends.length - 1; k >= 0; k -= step) picked.push(ends[k]);
  picked.reverse();
  const want = Math.max(6, Math.round((years * (weekly ? 52 : 12)) / step));
  return picked.slice(-want);
}

/** Bucket assignment by score, descending: bucket 0 = best. −1 = unscored. */
export function assignBuckets(scores: number[], nBuckets: number): number[] {
  const n = scores.length; const out = new Array<number>(n).fill(-1);
  const valid: number[] = []; for (let i = 0; i < n; i++) if (Number.isFinite(scores[i])) valid.push(i);
  if (valid.length < nBuckets) return out;
  valid.sort((a, b) => scores[b] - scores[a]);
  const step = valid.length / nBuckets;
  valid.forEach((i, r) => { out[i] = Math.min(nBuckets - 1, Math.floor(r / step)); });
  return out;
}

// ─── Walk-forward ────────────────────────────────────────────────────────────

function summarise(h: number, label: string, ics: number[], lss: number[], lag: number): RvHorizonSummary {
  const hit = (v: number[]) => (v.length ? v.filter((x) => x > 0).length / v.length : null);
  return {
    h, label, n: ics.length,
    icMean: ics.length ? mean(ics) : null, icT: ics.length >= 3 ? neweyWestT(ics, lag) : null, icHit: hit(ics),
    lsMean: lss.length ? mean(lss) : null, lsT: lss.length >= 3 ? neweyWestT(lss, lag) : null, lsHit: hit(lss),
  };
}

export function runRankValidate(panel: RankPanel, cfgIn: RankValidateCfg, onProgress?: (done: number, total: number) => void): RankValidateResult {
  const cfg: RankValidateCfg = { ...DEFAULT_RV_CFG, ...cfgIn };
  const weekly = cfg.cadence === "weekly";
  const horizons = cfg.horizons ?? (weekly ? RV_WEEKLY_HORIZONS : RV_HORIZONS);
  const labels = horizons.map((h) => RV_LABEL_OF[h] ?? `${h}d`);
  const n = panel.tickers.length, T = panel.dates.length, K = panel.metrics.length, H = horizons.length, B = Math.max(2, cfg.nBuckets);
  const groups = cfg.groups;
  const grpOf = (i: number) => (groups ? groups[i] : 0);
  const fwdLevel = panel.fwdLevel ?? null;

  // Time-series z only when it is blended in.
  const tsZ = cfg.alpha < 1 ? panel.values.map((rows) => rows.map((r) => tsZRow(r, cfg.tsWindow, cfg.tsMinBars))) : null;
  const warm = cfg.alpha < 1 ? cfg.tsMinBars : 0;
  const endIdxs = rebalanceIndices(panel.dates, cfg.every, cfg.years, warm, Math.min(...horizons), weekly ? "weekly" : "monthly");
  const total = endIdxs.length;

  const rows: RvDateRow[] = [];
  const icBy: number[][] = horizons.map(() => []), lsBy: number[][] = horizons.map(() => []);
  const memberIc: number[][][] = panel.metrics.map(() => horizons.map(() => [])), memberLs: number[][][] = panel.metrics.map(() => horizons.map(() => []));
  const bucketRets: number[][][] = horizons.map(() => Array.from({ length: B }, () => []));
  const fitRows: FitRow[] = [];
  const quadCells: number[][][] = horizons.map(() => [[], [], [], []]); // both, m1, m2, neither
  const quadDiff: number[][] = horizons.map(() => []);
  const equity: RankValidateResult["equity"] = [];
  let longCum = 1, shortCum = 1, lsCum = 1;

  endIdxs.forEach((d, di) => {
    const members = memberScoresAt(panel, cfg, tsZ, d);
    const comp = compositeOf(members, cfg.weights);
    const active: number[] = []; for (let i = 0; i < n; i++) if (Number.isFinite(comp[i])) active.push(i);
    if (active.length < cfg.minNames) { onProgress?.(di + 1, total); return; }
    const buckets = assignBuckets(comp, B);
    const ic: Array<number | null> = [], ls: Array<number | null> = [];

    // Forward returns per horizon, group-demeaned among the active names.
    const fwdBy = horizons.map((h) => {
      const f = new Array<number>(n).fill(NaN);
      if (d + h >= T) return f;
      for (const i of active) {
        const a = panel.closes[i][d], b = panel.closes[i][d + h];
        if (fwdLevel != null) { if (Number.isFinite(a) && Number.isFinite(b)) f[i] = ((b - a) * fwdLevel) / 100; }
        else if (Number.isFinite(a) && Number.isFinite(b) && a > 0 && b > 0) f[i] = b / a - 1;
      }
      if (groups) {
        const by = new Map<number, number[]>();
        for (const i of active) if (Number.isFinite(f[i])) (by.get(grpOf(i)) ?? by.set(grpOf(i), []).get(grpOf(i))!).push(i);
        for (const ms of by.values()) { const mu = mean(ms.map((i) => f[i])); for (const i of ms) f[i] -= mu; }
      }
      return f;
    });

    horizons.forEach((h, hi) => {
      const f = fwdBy[hi];
      const have = active.filter((i) => Number.isFinite(f[i]));
      if (have.length < cfg.minNames) { ic.push(null); ls.push(null); return; }
      const r = spearman(have.map((i) => comp[i]), have.map((i) => f[i]));
      ic.push(r); if (r !== null) icBy[hi].push(r);
      const top = have.filter((i) => buckets[i] === 0).map((i) => f[i]), bot = have.filter((i) => buckets[i] === B - 1).map((i) => f[i]);
      const spread = top.length && bot.length ? mean(top) - mean(bot) : null;
      ls.push(spread); if (spread !== null) lsBy[hi].push(spread);
      for (const i of have) if (buckets[i] >= 0) bucketRets[hi][buckets[i]].push(f[i]);
      // By member: IC and top-vs-bottom on the member's own score.
      for (let m = 0; m < K; m++) {
        const sm = members[m]; const hm = have.filter((i) => Number.isFinite(sm[i]));
        if (hm.length < cfg.minNames) continue;
        const rm = spearman(hm.map((i) => sm[i]), hm.map((i) => f[i])); if (rm !== null) memberIc[m][hi].push(rm);
        const bm = assignBuckets(hm.map((i) => sm[i]), B);
        const tm = hm.filter((_, k) => bm[k] === 0).map((i) => f[i]), bb = hm.filter((_, k) => bm[k] === B - 1).map((i) => f[i]);
        if (tm.length && bb.length) memberLs[m][hi].push(mean(tm) - mean(bb));
      }
      // Quadrant (two members): median split on each member score among the names with both.
      if (K === 2) {
        const both = have.filter((i) => Number.isFinite(members[0][i]) && Number.isFinite(members[1][i]));
        if (both.length >= Math.max(4, cfg.minNames)) {
          const m1 = median(both.map((i) => members[0][i])), m2 = median(both.map((i) => members[1][i]));
          const cell = (i: number) => { const a = members[0][i] >= m1, b = members[1][i] >= m2; return a && b ? 0 : a ? 1 : b ? 2 : 3; };
          const rets: number[][] = [[], [], [], []];
          for (const i of both) rets[cell(i)].push(f[i]);
          rets.forEach((v, c) => quadCells[hi][c].push(...v));
          const rest = [...rets[1], ...rets[2], ...rets[3]];
          if (rets[0].length && rest.length) quadDiff[hi].push(mean(rets[0]) - mean(rest));
        }
      }
    });

    // Fit rows: every member standardised cross-sectionally; y = demeaned first-horizon return.
    {
      const f = fwdBy[0];
      const full = active.filter((i) => Number.isFinite(f[i]) && members.every((sm) => Number.isFinite(sm[i])));
      if (full.length >= cfg.minNames) {
        const z = members.map((sm) => { const v = full.map((i) => sm[i]); const mu = mean(v), sd = std(v); return full.map((i) => (sd > 0 ? (sm[i] - mu) / sd : 0)); });
        const yMu = mean(full.map((i) => f[i]));
        full.forEach((i, a) => fitRows.push({ d: di, x: z.map((col) => col[a]), y: f[i] - yMu }));
      }
    }

    // Equity over the rebalance period (raw returns — it is a portfolio).
    const next = endIdxs[di + 1];
    if (next !== undefined) {
      const top: number[] = [], bot: number[] = [];
      for (const i of active) {
        const a = panel.closes[i][d], b = panel.closes[i][next];
        if (fwdLevel != null) {
          if (!(Number.isFinite(a) && Number.isFinite(b))) continue;
          const v = ((b - a) * fwdLevel) / 100;
          if (buckets[i] === 0) top.push(v); else if (buckets[i] === B - 1) bot.push(v);
          continue;
        }
        if (!(Number.isFinite(a) && Number.isFinite(b) && a > 0 && b > 0)) continue;
        if (buckets[i] === 0) top.push(b / a - 1); else if (buckets[i] === B - 1) bot.push(b / a - 1);
      }
      if (top.length && bot.length) {
        const l = mean(top), s = mean(bot);
        longCum *= 1 + l; shortCum *= 1 + s; lsCum *= 1 + (l - s);
        equity.push({ date: panel.dates[next], long: longCum, short: shortCum, ls: lsCum });
      }
    }

    rows.push({ date: panel.dates[d], idx: d, n: active.length, ic, ls });
    onProgress?.(di + 1, total);
  });

  const periodBars = Math.max(1, cfg.every) * (weekly ? 5 : 21);
  const lagFor = (h: number) => Math.max(0, Math.ceil(h / periodBars) - 1);
  const summaries = horizons.map((h, hi) => summarise(h, labels[hi], icBy[hi], lsBy[hi], lagFor(h)));
  const buckets: RvBucketStat[] = [];
  horizons.forEach((h, hi) => { for (let b = 0; b < B; b++) { const v = bucketRets[hi][b]; buckets.push({ h, label: labels[hi], bucket: b, n: v.length, mean: v.length ? mean(v) : NaN, median: v.length ? median(v) : NaN, hit: v.length ? v.filter((x) => x >= cfg.hitThreshold).length / v.length : NaN }); } });
  const byMember: RvMember[] = panel.metrics.map((metric, m) => ({
    metric, weight: cfg.weights[m] ?? 1, dir: cfg.dirs[m] ?? 1,
    summaries: horizons.map((h, hi) => summarise(h, labels[hi], memberIc[m][hi], memberLs[m][hi], lagFor(h))),
  }));
  const fit = K >= 2 ? fitMemberWeights(fitRows, K, cfg.lambda) : null;
  let quadrant: RvQuadrant | null = null;
  if (K === 2) {
    const names = ["both", "m1", "m2", "neither"] as const;
    const cellLabel = (c: number) => (c === 0 ? "Both good" : c === 1 ? `Only ${panel.metrics[0]} good` : c === 2 ? `Only ${panel.metrics[1]} good` : "Neither");
    quadrant = {
      cells: horizons.flatMap((h, hi) => names.map((key, c) => { const v = quadCells[hi][c]; return { key, label: cellLabel(c), h, hLabel: labels[hi], n: v.length, mean: v.length ? mean(v) : NaN, hit: v.length ? v.filter((x) => x >= cfg.hitThreshold).length / v.length : NaN }; })),
      brMinusRest: horizons.map((h, hi) => { const v = quadDiff[hi]; return { h, label: labels[hi], n: v.length, mean: v.length ? mean(v) : null, t: v.length >= 3 ? neweyWestT(v, lagFor(h)) : null, hit: v.length ? v.filter((x) => x > 0).length / v.length : null }; }),
    };
  }

  // Latest cross-section under this scorer (≥ 50 % coverage).
  let latest: RankValidateResult["latest"] = null;
  for (let d = T - 1; d >= Math.max(0, T - 40); d--) {
    const comp = compositeOf(memberScoresAt(panel, cfg, tsZ, d), cfg.weights);
    const scored = comp.map((s, i) => ({ ticker: panel.tickers[i], score: s })).filter((x) => Number.isFinite(x.score));
    if (scored.length >= Math.max(cfg.minNames, Math.floor(n * 0.5))) { latest = { date: panel.dates[d], scores: scored.sort((a, b) => b.score - a.score) }; break; }
  }

  const { groups: _g, ...rest } = cfg;
  return { horizons, labels, rows, summaries, buckets, equity, byMember, fit, quadrant, latest, nNames: n, cfg: { ...rest, ...(groups ? { groups: new Set(groups.filter((g) => g >= 0)).size } : {}) } };
}

/** Worker payload (structured-clone friendly: Float64Arrays travel intact). */
export interface RankValidatePayload { panel: RankPanel; cfg: RankValidateCfg }
