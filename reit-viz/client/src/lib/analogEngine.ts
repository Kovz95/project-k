// "When this stock last looked like this, what happened next?"
// (docs/indicator-analogs-plan.md, Part A). Takes today's readings, finds past
// dates that matched, and reports all the conditions together, each one alone,
// and the stock's normal behaviour. Pure and worker-safe.
//
// Rules that keep the numbers honest:
//  - An episode is a run of matching bars, counted once, at its first bar.
//  - Per horizon, episodes must be at least that horizon apart, so no window
//    overlaps another. n therefore falls as the horizon lengthens.
//  - Today is never its own match, and an unfinished horizon is left out.
//  - Percentile matching ranks each date against earlier dates only.
import type { OhlcBar } from "@/lib/indicators";
import { MEASURE_BY_ID, measureName, measureSeries, type MatchMode, type ParamValue } from "@/lib/analogMeasures";
import { regimeLabels, splitByRegime, type RegimeResult, type RegimeSpec } from "@/lib/analogRegime";

export interface AnalogCondition {
  id: string;
  measure: string;
  params: Record<string, ParamValue>;
  mode: MatchMode;
  /** ± for near, ±% for nearPct, ± percentile points for percentile. Unused by decile. */
  width: number;
  /** Used by range. */
  lo?: number | null;
  hi?: number | null;
  direction: "any" | "rising" | "falling";
}

export interface AnalogRequest {
  bars: OhlcBar[];
  /** Prices forward returns are measured on, one per bar. */
  prices: number[];
  /** Benchmark prices on the same bars; returns become relative to it. Ignored with `change`. */
  bench?: (number | null)[] | null;
  /** Outcome on a METRIC (docs/metric-expansion-partial-plan.md P10): `prices` then holds the
   *  metric on these bars (NaN where it has no value yet) and changes follow this spec. Absent =
   *  price, measured exactly as before. */
  change?: OutcomeChange | null;
  /** Readings for macro and metric conditions, by condition id, on these bars. */
  extra?: Record<string, { time: string; value: number }[]>;
  /** Splits the results by a macro regime; the points are already on these bars. */
  regime?: { points: { time: string; value: number }[]; spec: RegimeSpec } | null;
  conditions: AnalogCondition[];
  horizons: number[];
  /** Matching bars this close together are one episode. */
  mergeGap?: number;
  trials?: number;
}

/** How a metric outcome's change is measured: "pct" = (b/a − 1) × 100, "level" = (b − a) × scale
 *  (bp for a yield in getMetricSeries units = scale 100). */
export interface OutcomeChange { mode: "pct" | "level"; scale: number }

/** A metric outcome's change from a to b, or NaN when it isn't defined (missing values; a
 *  non-positive base in pct mode). Never used for price, whose code paths stay verbatim. */
export function outcomeChangeFn(c: OutcomeChange): (a: number, b: number) => number {
  if (c.mode === "level") return (a, b) => (Number.isFinite(a) && Number.isFinite(b) ? (b - a) * c.scale : NaN);
  return (a, b) => (a > 0 && b > 0 ? (b / a - 1) * 100 : NaN);
}

export interface Reading {
  id: string;
  name: string;
  today: number | null;
  todayPct: number | null;
  /** Direction over the last few bars. */
  rising: boolean | null;
  /** The band actually matched, in the measure's units or percentile points. */
  lo: number | null;
  hi: number | null;
  inPercentile: boolean;
  matchedDays: number;
  error?: string;
}

export interface HorizonRow {
  h: number;
  n: number;
  /** Episodes too recent for this horizon to have finished. */
  open: number;
  mean: number | null;
  median: number | null;
  p25: number | null;
  p75: number | null;
  hit: number | null;
  worst: number | null;
  best: number | null;
  /** Median of the worst drop and best rise inside the window, from entry. */
  maxDrop: number | null;
  maxRise: number | null;
  /** Mean minus the stock's every-day mean. */
  vsNormal: number | null;
  t: number | null;
  /** Share of random-date samples that did at least this well, away from normal. */
  luck: number | null;
  /** Luck after correcting for how many things this run tested. */
  q: number | null;
  /** Earlier halves vs later halves, relative to normal. */
  firstHalf: number | null;
  secondHalf: number | null;
  /** Walk-forward: what the episodes before each one said, against what happened. */
  walkTested: number;
  walkRight: number;
}

export interface PathPoint { d: number; median: number; p25: number; p75: number; n: number }

export interface AnalogSet {
  key: string;
  label: string;
  kind: "together" | "alone" | "normal";
  matchedDays: number;
  episodes: number;
  rows: HorizonRow[];
  path: PathPoint[];
  byYear: { year: string; episodes: number }[];
}

export interface EpisodeRow {
  date: string;
  days: number;
  readings: (number | null)[];
  fwd: (number | null)[];
  /** Which horizons count this episode, after spacing. */
  counted: boolean[];
}

export interface NearMiss { date: string; missed: string; fwd: (number | null)[] }
export interface FunnelStep { label: string; days: number; episodes: number }

export interface AnalogResult {
  asOf: string;
  bars: number;
  from: string;
  horizons: number[];
  readings: Reading[];
  sets: AnalogSet[];
  episodes: EpisodeRow[];
  funnel: FunnelStep[];
  nearMisses: NearMiss[];
  /** Distribution at each horizon for the headline set. */
  returnsByHorizon: number[][];
  tests: number;
  regime?: RegimeResult | null;
}

export const THIN_N = 10;
const MIN_PCT_HISTORY = 60;
const SLOPE_BARS = 5;
const MIN_PRIOR = 5;
const PATH_POINTS = 48;

export function alignSeries(times: string[], points: { time: string | number; value: number }[]): Float64Array {
  const at = new Map(points.map((p) => [String(p.time), p.value]));
  const out = new Float64Array(times.length).fill(NaN);
  for (let i = 0; i < times.length; i++) {
    const v = at.get(times[i]);
    if (v != null && Number.isFinite(v)) out[i] = v;
  }
  return out;
}

/** Each bar's rank among itself and earlier bars, 0–100. Never sees later bars. */
export function causalPercentile(values: Float64Array, minHistory = MIN_PCT_HISTORY): Float64Array {
  const out = new Float64Array(values.length).fill(NaN);
  const seen: number[] = [];
  for (let i = 0; i < values.length; i++) {
    const v = values[i];
    if (!Number.isFinite(v)) continue;
    let lo = 0, hi = seen.length;
    while (lo < hi) {
      const m = (lo + hi) >> 1;
      if (seen[m] < v) lo = m + 1; else hi = m;
    }
    const below = lo;
    let up = lo;
    while (up < seen.length && seen[up] === v) up++;
    seen.splice(lo, 0, v);
    if (seen.length >= minHistory) out[i] = ((below + (up - below) / 2 + 0.5) / seen.length) * 100;
  }
  return out;
}

const roundTo = (v: number, digits: number) => Number(v.toFixed(digits));

/** 1–10: which tenth of its history a 0–100 percentile falls in. */
export const decileOf = (p: number) => Math.min(10, Math.max(1, Math.floor(p / 10) + 1));

export interface MatchOut { mask: Uint8Array; lo: number | null; hi: number | null; pct: Float64Array | null }

/** Which bars before `today` match a condition. */
export function matchCondition(values: Float64Array, c: AnalogCondition, today: number, digits = 2): MatchOut {
  const n = values.length;
  const mask = new Uint8Array(n);
  const now = values[today];
  if (!Number.isFinite(now) && c.mode !== "range") return { mask, lo: null, hi: null, pct: null };
  let lo: number | null = null, hi: number | null = null;
  let pct: Float64Array | null = null;
  let test: (i: number) => boolean;
  switch (c.mode) {
    case "exact": {
      const want = roundTo(now, digits);
      lo = want; hi = want;
      test = (i) => roundTo(values[i], digits) === want;
      break;
    }
    case "state":
      lo = now; hi = now;
      test = (i) => values[i] === now;
      break;
    case "range": {
      lo = c.lo ?? -Infinity; hi = c.hi ?? Infinity;
      const a = lo, b = hi;
      test = (i) => values[i] >= a && values[i] <= b;
      break;
    }
    case "nearPct": {
      const w = Math.abs(now) * (c.width / 100);
      lo = now - w; hi = now + w;
      const a = lo, b = hi;
      test = (i) => values[i] >= a && values[i] <= b;
      break;
    }
    case "percentile":
    case "decile": {
      pct = causalPercentile(values);
      const p = pct[today];
      if (!Number.isFinite(p)) return { mask, lo: null, hi: null, pct };
      // Decile: the fixed tenth of its own history today's reading sits in
      // (10th–20th pct = decile 2), both edges included, as a peer band reads it.
      if (c.mode === "decile") { lo = decileOf(p) * 10 - 10; hi = lo + 10; }
      else { lo = Math.max(0, p - c.width); hi = Math.min(100, p + c.width); }
      const a = lo, b = hi, ranks = pct;
      test = (i) => ranks[i] >= a && ranks[i] <= b;
      break;
    }
    default: {
      lo = now - c.width; hi = now + c.width;
      const a = lo, b = hi;
      test = (i) => values[i] >= a && values[i] <= b;
    }
  }
  for (let i = 0; i < today; i++) {
    if (!Number.isFinite(values[i]) || !test(i)) continue;
    if (c.direction !== "any") {
      const prev = values[i - SLOPE_BARS];
      if (i < SLOPE_BARS || !Number.isFinite(prev)) continue;
      if (c.direction === "rising" ? values[i] <= prev : values[i] >= prev) continue;
    }
    mask[i] = 1;
  }
  return { mask, lo, hi, pct };
}

/** First bar of each run. Runs split by `gap` bars or fewer are the same episode. */
export function toEpisodes(mask: Uint8Array, gap: number): { start: number; days: number }[] {
  const out: { start: number; days: number }[] = [];
  let last = -Infinity;
  for (let i = 0; i < mask.length; i++) {
    if (!mask[i]) continue;
    if (i - last > gap + 1) out.push({ start: i, days: 1 });
    else out[out.length - 1].days++;
    last = i;
  }
  return out;
}

/** Keeps starts at least `h` bars apart, earliest first, so windows don't overlap. */
export function spaced(starts: number[], h: number): number[] {
  const out: number[] = [];
  let next = -Infinity;
  for (const s of starts) {
    if (s < next) continue;
    out.push(s);
    next = s + h;
  }
  return out;
}

/** Benjamini-Hochberg adjusted values, same order as the input. */
export function adjustForManyTests(p: number[]): number[] {
  const order = p.map((v, i) => ({ v, i })).sort((a, b) => a.v - b.v);
  const out = new Array<number>(p.length);
  let run = 1;
  for (let k = order.length - 1; k >= 0; k--) {
    run = Math.min(run, (order[k].v * p.length) / (k + 1));
    out[order[k].i] = run;
  }
  return out;
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const q = (s: number[], f: number) => {
  if (!s.length) return NaN;
  const x = (s.length - 1) * f, i = Math.floor(x);
  return i + 1 < s.length ? s[i] + (s[i + 1] - s[i]) * (x - i) : s[i];
};
const avg = (a: number[]) => a.reduce((s, v) => s + v, 0) / a.length;
const finiteOrNull = (v: number) => (Number.isFinite(v) ? v : null);

function forwardReturns(req: AnalogRequest, h: number): Float64Array {
  const { prices, bench } = req;
  const n = prices.length;
  const out = new Float64Array(n).fill(NaN);
  if (req.change) {
    const fn = outcomeChangeFn(req.change);
    for (let i = 0; i + h < n; i++) out[i] = fn(prices[i], prices[i + h]);
    return out;
  }
  for (let i = 0; i + h < n; i++) {
    const a = prices[i], b = prices[i + h];
    if (!(a > 0) || !(b > 0)) continue;
    let r = (b / a - 1) * 100;
    if (bench) {
      const x = bench[i], y = bench[i + h];
      if (!(x != null && x > 0 && y != null && y > 0)) continue;
      r -= (y / x - 1) * 100;
    }
    out[i] = r;
  }
  return out;
}

/** Worst and best close inside the window, from the entry close. */
function excursion(prices: number[], i: number, h: number, fn?: ((a: number, b: number) => number) | null): [number, number] {
  let lo = 0, hi = 0;
  const p = prices[i];
  for (let k = i + 1; k <= i + h && k < prices.length; k++) {
    const r = fn ? fn(p, prices[k]) : (prices[k] / p - 1) * 100;
    if (fn && !Number.isFinite(r)) continue;
    if (r < lo) lo = r;
    if (r > hi) hi = r;
  }
  return [lo, hi];
}

/** Mean of `n` random windows spaced like the real ones, many times over. Spreads
 *  the spare room at random between windows, so it works however tightly the
 *  real episodes fit; picking dates one by one and rejecting clashes runs out. */
function randomMeans(ret: Float64Array, valid: number[], n: number, h: number, trials: number, rand: () => number): number[] {
  const out: number[] = [];
  const L = valid.length;
  const gap = n > 1 ? Math.min(h, Math.floor((L - 1) / (n - 1))) : h;
  const slack = L - 1 - (n - 1) * gap;
  if (slack < 0) return out;
  const offsets = new Float64Array(n);
  for (let t = 0; t < trials; t++) {
    for (let k = 0; k < n; k++) offsets[k] = rand() * (slack + 1);
    offsets.sort();
    let sum = 0;
    for (let k = 0; k < n; k++) sum += ret[valid[Math.floor(offsets[k]) + k * gap]];
    out.push(sum / n);
  }
  return out;
}

interface SetInput { key: string; label: string; kind: AnalogSet["kind"]; mask: Uint8Array }

function buildSet(s: SetInput, req: AnalogRequest, rets: Float64Array[], valid: number[][], normal: number[], times: string[], gap: number, trials: number, seed: number): AnalogSet {
  const eps = toEpisodes(s.mask, gap);
  const starts = eps.map((e) => e.start);
  const matchedDays = s.mask.reduce((a, b) => a + b, 0);
  const rand = mulberry32(seed);
  const rows: HorizonRow[] = req.horizons.map((h, hi) => {
    const ret = rets[hi];
    const finished = starts.filter((i) => Number.isFinite(ret[i]));
    const picks = spaced(finished, h);
    const vals = picks.map((i) => ret[i]);
    const n = vals.length;
    const empty: HorizonRow = {
      h, n, open: starts.length - finished.length, mean: null, median: null, p25: null, p75: null, hit: null, worst: null,
      best: null, maxDrop: null, maxRise: null, vsNormal: null, t: null, luck: null, q: null, firstHalf: null, secondHalf: null,
      walkTested: 0, walkRight: 0,
    };
    if (!n) return empty;
    const sorted = [...vals].sort((a, b) => a - b);
    const mean = avg(vals);
    const base = normal[hi];
    const sd = n > 1 ? Math.sqrt(vals.reduce((a, v) => a + (v - mean) ** 2, 0) / (n - 1)) : 0;
    const exc = picks.map((i) => excursion(req.prices, i, h, req.change ? outcomeChangeFn(req.change) : null));
    const drops = exc.map((e) => e[0]).sort((a, b) => a - b);
    const rises = exc.map((e) => e[1]).sort((a, b) => a - b);
    const excess = vals.map((v) => v - base);
    const half = Math.floor(n / 2);

    // Walk-forward: only episodes finished before this one can inform it. The
    // comparison is against what normal was up to that date too.
    let walkTested = 0, walkRight = 0;
    const seenRet: number[] = [];
    let sum = 0, cnt = 0, cursor = 0;
    for (let j = 0; j < n; j++) {
      const i = picks[j];
      while (cursor < valid[hi].length && valid[hi][cursor] + h <= i) { sum += ret[valid[hi][cursor]]; cnt++; cursor++; }
      const finishedPrior = picks.slice(0, j).filter((p) => p + h <= i);
      if (finishedPrior.length >= MIN_PRIOR && cnt > 0) {
        const normalThen = sum / cnt;
        const said = avg(finishedPrior.map((p) => ret[p])) - normalThen;
        const did = ret[i] - normalThen;
        walkTested++;
        if (Math.sign(said) === Math.sign(did)) walkRight++;
      }
      seenRet.push(ret[i]);
    }

    let luck: number | null = null;
    if (s.kind !== "normal" && n >= 3 && trials > 0) {
      const sims = randomMeans(ret, valid[hi], n, h, trials, rand);
      if (sims.length) {
        const hits = mean >= base ? sims.filter((m) => m >= mean).length : sims.filter((m) => m <= mean).length;
        luck = (hits + 1) / (sims.length + 1);
      }
    }
    return {
      ...empty, mean, median: q(sorted, 0.5), p25: q(sorted, 0.25), p75: q(sorted, 0.75),
      hit: (vals.filter((v) => v > 0).length / n) * 100, worst: sorted[0], best: sorted[n - 1],
      maxDrop: q(drops, 0.5), maxRise: q(rises, 0.5), vsNormal: mean - base,
      t: sd > 0 && n > 1 ? (mean - base) / (sd / Math.sqrt(n)) : null, luck,
      firstHalf: half ? avg(excess.slice(0, half)) : null,
      secondHalf: n - half ? avg(excess.slice(half)) : null,
      walkTested, walkRight,
    };
  });

  const maxH = Math.max(...req.horizons);
  const step = Math.max(1, Math.ceil(maxH / PATH_POINTS));
  const path: PathPoint[] = [];
  const last = req.prices.length - 1;
  for (let d = 0; d <= maxH; d += step) {
    const v: number[] = [];
    if (req.change) {
      const fn = outcomeChangeFn(req.change);
      for (const i of starts) if (i + d <= last) { const r = fn(req.prices[i], req.prices[i + d]); if (Number.isFinite(r)) v.push(r); }
    } else for (const i of starts) if (i + d <= last) v.push((req.prices[i + d] / req.prices[i] - 1) * 100);
    if (!v.length) continue;
    v.sort((a, b) => a - b);
    path.push({ d, median: q(v, 0.5), p25: q(v, 0.25), p75: q(v, 0.75), n: v.length });
  }
  const years = new Map<string, number>();
  for (const i of starts) { const y = times[i].slice(0, 4); years.set(y, (years.get(y) ?? 0) + 1); }
  return {
    key: s.key, label: s.label, kind: s.kind, matchedDays, episodes: eps.length, rows, path,
    byYear: [...years.entries()].map(([year, episodes]) => ({ year, episodes })),
  };
}

export function runAnalogs(req: AnalogRequest): AnalogResult {
  const { bars, conditions, horizons } = req;
  const gap = req.mergeGap ?? 3;
  const trials = req.trials ?? 1000;
  const times = bars.map((b) => String(b.time));
  const n = bars.length;
  const today = n - 1;

  const readings: Reading[] = [];
  const masks: Uint8Array[] = [];
  const series: Float64Array[] = [];
  for (const c of conditions) {
    const m = MEASURE_BY_ID.get(c.measure);
    const name = m ? measureName(m, c.params) : c.measure;
    if (!m) { readings.push({ id: c.id, name, today: null, todayPct: null, rising: null, lo: null, hi: null, inPercentile: false, matchedDays: 0, error: "Unknown measure" }); masks.push(new Uint8Array(n)); series.push(new Float64Array(n).fill(NaN)); continue; }
    const values = alignSeries(times, m.external ? req.extra?.[c.id] ?? [] : measureSeries(m, bars, c.params));
    const out = matchCondition(values, c, today, m.digits);
    const prev = values[today - SLOPE_BARS];
    readings.push({
      id: c.id, name, today: finiteOrNull(values[today]),
      todayPct: out.pct ? finiteOrNull(out.pct[today]) : finiteOrNull(causalPercentile(values)[today]),
      rising: Number.isFinite(values[today]) && Number.isFinite(prev) ? values[today] > prev : null,
      lo: out.lo != null && Number.isFinite(out.lo) ? out.lo : null,
      hi: out.hi != null && Number.isFinite(out.hi) ? out.hi : null,
      inPercentile: c.mode === "percentile" || c.mode === "decile",
      matchedDays: out.mask.reduce((a, b) => a + b, 0),
      error: Number.isFinite(values[today]) ? undefined : "No reading on the last bar",
    });
    masks.push(out.mask);
    series.push(values);
  }

  const together = new Uint8Array(n);
  if (masks.length) for (let i = 0; i < n; i++) together[i] = masks.every((m) => m[i]) ? 1 : 0;

  // "Normal" covers the same era: bars where every chosen indicator had a reading.
  const covered = new Uint8Array(n);
  for (let i = 0; i < today; i++) covered[i] = series.every((s) => Number.isFinite(s[i])) ? 1 : 0;
  const rets = horizons.map((h) => forwardReturns(req, h));
  const valid = rets.map((r) => { const v: number[] = []; for (let i = 0; i < today; i++) if (covered[i] && Number.isFinite(r[i])) v.push(i); return v; });
  const normal = rets.map((r, k) => (valid[k].length ? avg(valid[k].map((i) => r[i])) : 0));

  const inputs: SetInput[] = [];
  if (conditions.length > 1) inputs.push({ key: "together", label: conditions.length === 2 ? "Both together" : `All ${conditions.length} together`, kind: "together", mask: together });
  conditions.forEach((c, i) => inputs.push({ key: c.id, label: conditions.length > 1 ? `${readings[i].name} alone` : readings[i].name, kind: conditions.length > 1 ? "alone" : "together", mask: masks[i] }));
  const sets = inputs.map((s, i) => buildSet(s, req, rets, valid, normal, times, gap, trials, 1009 + i * 7919));

  // Normal: every bar, overlapping by design. It's a reference, not a test.
  const normalRows: HorizonRow[] = horizons.map((h, k) => {
    const vals = valid[k].map((i) => rets[k][i]);
    const sorted = [...vals].sort((a, b) => a - b);
    const exc = valid[k].filter((_, j) => j % Math.max(1, Math.floor(h / 2)) === 0).map((i) => excursion(req.prices, i, h, req.change ? outcomeChangeFn(req.change) : null));
    const drops = exc.map((e) => e[0]).sort((a, b) => a - b), rises = exc.map((e) => e[1]).sort((a, b) => a - b);
    return {
      h, n: vals.length, open: 0, mean: vals.length ? avg(vals) : null, median: finiteOrNull(q(sorted, 0.5)), p25: finiteOrNull(q(sorted, 0.25)),
      p75: finiteOrNull(q(sorted, 0.75)), hit: vals.length ? (vals.filter((v) => v > 0).length / vals.length) * 100 : null,
      worst: sorted[0] ?? null, best: sorted[sorted.length - 1] ?? null, maxDrop: finiteOrNull(q(drops, 0.5)), maxRise: finiteOrNull(q(rises, 0.5)),
      vsNormal: null, t: null, luck: null, q: null, firstHalf: null, secondHalf: null, walkTested: 0, walkRight: 0,
    };
  });
  const maxH = Math.max(...horizons);
  const step = Math.max(1, Math.ceil(maxH / PATH_POINTS));
  const normalPath: PathPoint[] = [];
  for (let d = 0; d <= maxH; d += step) {
    const v: number[] = [];
    if (req.change) {
      const fn = outcomeChangeFn(req.change);
      for (let i = 0; i + d < n; i += 3) if (covered[i]) { const r = fn(req.prices[i], req.prices[i + d]); if (Number.isFinite(r)) v.push(r); }
    } else for (let i = 0; i + d < n; i += 3) if (covered[i]) v.push((req.prices[i + d] / req.prices[i] - 1) * 100);
    if (!v.length) continue;
    v.sort((a, b) => a - b);
    normalPath.push({ d, median: q(v, 0.5), p25: q(v, 0.25), p75: q(v, 0.75), n: v.length });
  }
  sets.push({ key: "normal", label: "Every day (normal)", kind: "normal", matchedDays: covered.reduce((a, b) => a + b, 0), episodes: 0, rows: normalRows, path: normalPath, byYear: [] });

  // Correct for everything this run tested at once.
  const cells: HorizonRow[] = sets.flatMap((s) => s.rows.filter((r) => r.luck != null));
  const adjusted = adjustForManyTests(cells.map((r) => r.luck!));
  cells.forEach((r, i) => { r.q = adjusted[i]; });

  const headline = conditions.length > 1 ? together : masks[0] ?? new Uint8Array(n);
  const headEps = toEpisodes(headline, gap);
  const countedBy = horizons.map((h, k) => new Set(spaced(headEps.map((e) => e.start).filter((i) => Number.isFinite(rets[k][i])), h)));
  const episodes: EpisodeRow[] = headEps.map((e) => ({
    date: times[e.start],
    days: e.days,
    readings: series.map((s) => finiteOrNull(s[e.start])),
    fwd: rets.map((r) => finiteOrNull(r[e.start])),
    counted: countedBy.map((s) => s.has(e.start)),
  })).reverse();
  const returnsByHorizon = horizons.map((h, k) => [...countedBy[k]].map((i) => rets[k][i]));

  const funnel: FunnelStep[] = [];
  const running = new Uint8Array(n).fill(1);
  masks.forEach((m, i) => {
    for (let k = 0; k < n; k++) running[k] = running[k] && m[k] ? 1 : 0;
    funnel.push({ label: readings[i].name, days: running.reduce((a, b) => a + b, 0), episodes: toEpisodes(running, gap).length });
  });

  // Dates that met all but one, newest first: which condition stood in the way?
  const nearMisses: NearMiss[] = [];
  if (masks.length >= 2) {
    const almost = new Uint8Array(n);
    for (let i = 0; i < today; i++) {
      const met = masks.reduce((a, m) => a + m[i], 0);
      if (met === masks.length - 1 && covered[i]) almost[i] = 1;
    }
    for (const e of toEpisodes(almost, gap).reverse().slice(0, 100)) {
      const miss = masks.findIndex((m) => !m[e.start]);
      nearMisses.push({ date: times[e.start], missed: readings[miss]?.name ?? "", fwd: rets.map((r) => finiteOrNull(r[e.start])) });
    }
  }

  let regime: RegimeResult | null = null;
  if (req.regime) {
    const values = alignSeries(times, req.regime.points);
    const { spec } = req.regime;
    regime = splitByRegime({
      spec, values, labels: regimeLabels(values, spec, spec.mode === "history" ? causalPercentile(values) : undefined), horizons, rets, valid, trials, rand: mulberry32(40503), adjust: adjustForManyTests,
      sets: inputs.map((s) => {
        const starts = toEpisodes(s.mask, gap).map((e) => e.start);
        return { key: s.key, label: s.label, picks: horizons.map((h, k) => spaced(starts.filter((i) => Number.isFinite(rets[k][i])), h)) };
      }),
    });
  }

  return { asOf: times[today] ?? "", bars: n, from: times[0] ?? "", horizons, readings, sets, episodes, funnel, nearMisses, returnsByHorizon, tests: cells.length, regime };
}

/** Today's readings only, for showing the match range before a run. */
export function readToday(bars: OhlcBar[], conditions: AnalogCondition[], extra?: AnalogRequest["extra"]): Reading[] {
  return runAnalogs({ bars, prices: bars.map((b) => b.close), conditions, horizons: [1], trials: 0, extra }).readings;
}
