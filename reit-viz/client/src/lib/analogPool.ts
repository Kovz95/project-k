// Analogs across peers (docs/indicator-analogs-plan.md, Part C). The same setup,
// tested on every name in a group, for far more episodes than one stock has.
//
// REITs move together, so 300 episodes across peers are nowhere near 300
// independent events. Two things keep the statistics honest:
//  - t-stats cluster by calendar month, so a shared month counts once;
//  - the luck test shifts every name's episodes by the same number of bars, so
//    the random version keeps the same clustering across names and through time.
import type { OhlcBar } from "@/lib/indicators";
import { outcomeChangeFn, type OutcomeChange } from "@/lib/analogEngine";
import { MEASURE_BY_ID, carryOnto, measureSeries, type ParamValue } from "@/lib/analogMeasures";
import {
  addNameToRegime, calendarPositions, regimeCalendar, regimeLabels, regimePoolAcc, summarizeRegimePool,
  type PoolRegimeResult, type RegimePoolAcc, type RegimeSpec,
} from "@/lib/analogRegime";
import {
  adjustForManyTests, alignSeries, causalPercentile, spaced, toEpisodes, type AnalogCondition, type Reading,
} from "@/lib/analogEngine";

export interface PoolBand {
  measure: string;
  params: Record<string, ParamValue>;
  kind: "value" | "percentile" | "state";
  lo: number | null;
  hi: number | null;
  direction: AnalogCondition["direction"];
  /** Macro readings, shared by every name. */
  extra?: { time: string; value: number }[];
}

/** `change` set = `prices` holds a METRIC on these bars (NaN before it exists) and returns are
 *  that metric's change (docs/metric-expansion-partial-plan.md P10); absent = price, verbatim. */
export interface PoolName { label: string; bars: OhlcBar[]; prices: number[]; change?: OutcomeChange | null }

export interface PoolHorizon {
  /** Return from each counted episode, and the same less that name's normal. */
  rets: number[];
  excess: number[];
  months: string[];
  /** Summed excess for each shifted trial. */
  sims: Float64Array;
}

export interface NameResult {
  label: string;
  /** All conditions are met on this name's last bar. */
  inNow: boolean;
  episodes: number;
  horizons: { n: number; median: number | null; vsNormal: number | null }[];
  pooled: PoolHorizon[];
}

export interface PoolRow {
  h: number;
  n: number;
  names: number;
  months: number;
  median: number | null;
  mean: number | null;
  hit: number | null;
  vsNormal: number | null;
  /** t-stat of monthly mean excess. */
  tMonths: number | null;
  luck: number | null;
  q: number | null;
}

export interface PoolResult {
  horizons: number[];
  tested: number;
  skipped: string[];
  rows: PoolRow[];
  byName: Omit<NameResult, "pooled">[];
  regime?: PoolRegimeResult | null;
}

const SLOPE_BARS = 5;
const MIN_BARS = 250;

/** The anchor stock's bands, fixed, so every peer faces the same test. */
export function bandsFrom(conditions: AnalogCondition[], readings: Reading[], extra?: Record<string, { time: string; value: number }[]>, keepMetrics = false): PoolBand[] {
  return conditions.filter((c) => keepMetrics || MEASURE_BY_ID.get(c.measure)?.external !== "metric").map((c) => {
    const r = readings.find((x) => x.id === c.id);
    const m = MEASURE_BY_ID.get(c.measure);
    return {
      measure: c.measure, params: c.params, direction: c.direction, lo: r?.lo ?? null, hi: r?.hi ?? null,
      kind: m?.kind === "state" ? "state" : r?.inPercentile ? "percentile" : "value",
      extra: m?.external === "macro" ? extra?.[c.id] : undefined,
    };
  });
}

function bandHits(values: Float64Array, b: PoolBand): Uint8Array {
  const source = b.kind === "percentile" ? causalPercentile(values) : values;
  const lo = b.lo ?? -Infinity, hi = b.hi ?? Infinity;
  const out = new Uint8Array(values.length);
  for (let i = 0; i < values.length; i++) {
    const v = source[i];
    if (!Number.isFinite(v) || v < lo || v > hi) continue;
    if (b.direction !== "any") {
      const prev = values[i - SLOPE_BARS];
      if (i < SLOPE_BARS || !Number.isFinite(prev)) continue;
      if (b.direction === "rising" ? values[i] <= prev : values[i] >= prev) continue;
    }
    out[i] = 1;
  }
  return out;
}

/** Is the last bar inside every band? For a saved setup's nightly check. */
export function setupToday(bars: OhlcBar[], bands: PoolBand[]): { inNow: boolean; date: string; readings: (number | null)[] } {
  const times = bars.map((b) => String(b.time));
  const last = times.length - 1;
  const values = bands.map((b) => alignSeries(times, b.extra ?? measureSeries(MEASURE_BY_ID.get(b.measure)!, bars, b.params)));
  const inNow = bands.length > 0 && bands.every((b, i) => bandHits(values[i], b)[last] === 1);
  return { inNow, date: times[last] ?? "", readings: values.map((v) => (Number.isFinite(v[last]) ? v[last] : null)) };
}

const avg = (a: number[]) => a.reduce((s, v) => s + v, 0) / a.length;
function medianOf(a: number[]): number | null {
  if (!a.length) return null;
  const s = [...a].sort((x, y) => x - y), m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

export function analyzeName(name: PoolName, bands: PoolBand[], horizons: number[], gap: number, shifts: number[], regime?: RegimePoolAcc | null): NameResult | null {
  const { bars, prices, label } = name;
  const fn = name.change ? outcomeChangeFn(name.change) : null;
  const n = bars.length;
  if (n < MIN_BARS) return null;
  const today = n - 1;
  const times = bars.map((b) => String(b.time));
  const series = bands.map((b) => alignSeries(times, b.extra ? carryOnto(times, b.extra, 0, 10) : measureSeries(MEASURE_BY_ID.get(b.measure)!, bars, b.params)));
  const hits = bands.map((b, i) => bandHits(series[i], b));
  const mask = new Uint8Array(n);
  for (let i = 0; i < today; i++) mask[i] = hits.every((h) => h[i]) ? 1 : 0;
  const inNow = hits.length > 0 && hits.every((h) => h[today]);
  const eps = toEpisodes(mask, gap);
  const starts = eps.map((e) => e.start);

  const onCalendar = regime ? calendarPositions(regime.cal, times) : null;
  const out: NameResult["pooled"] = [];
  const rows: NameResult["horizons"] = [];
  for (const [k, h] of horizons.entries()) {
    // Every usable bar's return, in order. The shifted test walks this list.
    const flat: number[] = [];
    const posOf = new Int32Array(n).fill(-1);
    for (let i = 0; i + h < n; i++) {
      if (fn) {
        const r = fn(prices[i], prices[i + h]);
        if (!Number.isFinite(r) || !series.every((s) => Number.isFinite(s[i]))) continue;
        posOf[i] = flat.length;
        flat.push(r);
        continue;
      }
      if (!(prices[i] > 0) || !(prices[i + h] > 0) || !series.every((s) => Number.isFinite(s[i]))) continue;
      posOf[i] = flat.length;
      flat.push((prices[i + h] / prices[i] - 1) * 100);
    }
    const sims = new Float64Array(shifts.length);
    const picks = spaced(starts.filter((i) => posOf[i] >= 0), h);
    if (!flat.length || !picks.length) {
      out.push({ rets: [], excess: [], months: [], sims });
      rows.push({ n: 0, median: null, vsNormal: null });
      continue;
    }
    const normal = avg(flat);
    const L = flat.length;
    const rets = picks.map((i) => flat[posOf[i]]);
    const excess = rets.map((r) => r - normal);
    for (let t = 0; t < shifts.length; t++) {
      let sum = 0;
      for (const i of picks) {
        // Counted from the end, so names with shorter histories stay date-aligned.
        const fromEnd = (L - 1 - posOf[i] + shifts[t]) % L;
        sum += flat[L - 1 - fromEnd] - normal;
      }
      sims[t] = sum;
    }
    const months = picks.map((i) => times[i].slice(0, 7));
    if (regime && onCalendar) {
      const pos = new Int32Array(L);
      for (let i = 0; i < n; i++) if (posOf[i] >= 0) pos[posOf[i]] = onCalendar[i];
      addNameToRegime(regime, k, pos, flat, picks.map((i) => posOf[i]), months);
    }
    out.push({ rets, excess, months, sims });
    rows.push({ n: rets.length, median: medianOf(rets), vsNormal: avg(excess) });
  }
  return { label, inNow, episodes: eps.length, horizons: rows, pooled: out };
}

function monthT(excess: number[], months: string[]): { t: number | null; months: number } {
  const by = new Map<string, { s: number; c: number }>();
  excess.forEach((v, i) => {
    const e = by.get(months[i]) ?? { s: 0, c: 0 };
    e.s += v; e.c++;
    by.set(months[i], e);
  });
  const m = [...by.values()].map((e) => e.s / e.c);
  if (m.length < 5) return { t: null, months: m.length };
  const mean = avg(m);
  const sd = Math.sqrt(m.reduce((a, v) => a + (v - mean) ** 2, 0) / (m.length - 1));
  return { t: sd > 0 ? mean / (sd / Math.sqrt(m.length)) : null, months: m.length };
}

/** Bar shifts shared by every name, spread across the history. */
export function makeShifts(trials: number, minShift: number, maxShift: number, seed = 20261107): number[] {
  let a = seed >>> 0;
  const rand = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return Array.from({ length: trials }, () => minShift + Math.floor(rand() * Math.max(1, maxShift - minShift)));
}

/** The regime calendar for a peer run, from the anchor stock's bars. */
export function poolRegime(times: string[], points: { time: string; value: number }[], spec: RegimeSpec, horizons: number[], trials: number): RegimePoolAcc {
  const values = alignSeries(times, points);
  const labels = regimeLabels(values, spec, spec.mode === "history" ? causalPercentile(values) : undefined);
  const maxH = Math.max(...horizons);
  const cal = regimeCalendar(spec, times, values, labels, (span) => (span >= 4 * maxH ? makeShifts(trials, maxH, span - maxH, 40503) : []));
  return regimePoolAcc(cal, horizons);
}

export function summarizePool(results: NameResult[], skipped: string[], horizons: number[], regime?: RegimePoolAcc | null): PoolResult {
  const rows: PoolRow[] = horizons.map((h, k) => {
    const rets: number[] = [], excess: number[] = [], months: string[] = [];
    let names = 0;
    const trials = results[0]?.pooled[k]?.sims.length ?? 0;
    const sims = new Float64Array(trials);
    for (const r of results) {
      const p = r.pooled[k];
      if (!p.rets.length) continue;
      names++;
      rets.push(...p.rets); excess.push(...p.excess); months.push(...p.months);
      for (let t = 0; t < trials; t++) sims[t] += p.sims[t];
    }
    const n = rets.length;
    if (!n) return { h, n, names, months: 0, median: null, mean: null, hit: null, vsNormal: null, tMonths: null, luck: null, q: null };
    const total = excess.reduce((a, b) => a + b, 0);
    let beat = 0;
    for (let t = 0; t < trials; t++) if (total >= 0 ? sims[t] >= total : sims[t] <= total) beat++;
    const mt = monthT(excess, months);
    return {
      h, n, names, months: mt.months, median: medianOf(rets), mean: avg(rets), hit: (rets.filter((v) => v > 0).length / n) * 100,
      vsNormal: total / n, tMonths: mt.t, luck: trials ? (beat + 1) / (trials + 1) : null, q: null,
    };
  });
  const tested = rows.filter((r) => r.luck != null);
  const adjusted = adjustForManyTests(tested.map((r) => r.luck!));
  tested.forEach((r, i) => { r.q = adjusted[i]; });
  const byName = results.map(({ pooled: _p, ...rest }) => rest).sort((a, b) => Number(b.inNow) - Number(a.inNow) || b.episodes - a.episodes);
  return { horizons, tested: results.length, skipped, rows, byName, regime: regime ? summarizeRegimePool(regime, horizons, adjustForManyTests) : null };
}
