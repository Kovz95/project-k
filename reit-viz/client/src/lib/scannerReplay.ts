// Scanner replay: run the scan on past dates using only what was known then, and
// see what its picks did next. Each date's rows are kept, so a new rule re-reads
// them instantly. No app imports: the worker loads this file.
import { analyzeTicker } from "@/lib/scannerSingle";
import { analyzePairSignals } from "@/lib/pairSignalAnalyzer";
import { scannerPairAlertScore, tradeHitOf, type ScannerPairAlertRule, type ScannerPoint } from "@/lib/scannerPairRow";

export type ReplayMode = "singles" | "pairs";

export const REPLAY_HORIZON = 20;
/** About three years of bars before the first date, so buckets have a history. */
export const REPLAY_WARMUP = 756;
/** Singles are judged against the group, which needs a group. */
export const REPLAY_MIN_SINGLES = 5;
/** Fewer dates than this can't support a verdict. */
export const REPLAY_MIN_DATES = 20;
/** Bars between dates. Never under the horizon, so one date's 20 days end
 *  before the next begins and the dates are separate tests. */
export const REPLAY_STEPS = [{ bars: 21, label: "Every month" }, { bars: 63, label: "Every quarter" }];

/** A name's bar can trail a date by a holiday, not by a dead listing. */
const MAX_STALE_MS = 7 * 86400000;
/** Per row: direction (0 = no trade), next-20-day % move, worked %, n, |move| %. */
const STRIDE = 5;

export interface ReplayDay { date: string; rows: Float32Array }

/** Dates to test: spaced along the longest calendar, past warmup, with 20 bars after. */
export function replayDates(series: ScannerPoint[][], step: number): string[] {
  const cal = series.reduce((a, b) => (a.length >= b.length ? a : b), [] as ScannerPoint[]);
  const out: string[] = [];
  for (let i = REPLAY_WARMUP; i + REPLAY_HORIZON < cal.length; i += step) out.push(cal[i].time);
  return out;
}

/** Index of the name's last bar on or before `date`, or -1. */
function barAt(p: ScannerPoint[], date: string): number {
  let lo = 0, hi = p.length - 1, at = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (p[mid].time <= date) { at = mid; lo = mid + 1; } else hi = mid - 1;
  }
  if (at < 0 || Date.parse(date) - Date.parse(p[at].time) > MAX_STALE_MS) return -1;
  return at;
}

function moveFrom(p: ScannerPoint[], i: number): number | null {
  const j = i + REPLAY_HORIZON;
  return j < p.length ? (p[j].value / p[i].value - 1) * 100 : null;
}

/** Signal on a metric (singles only): `signals[k][i]` is the metric carried onto `series[k][i]`'s
 *  date (lib/metricOnPrice). The analysis reads the metric up to the date; the next-20-day move
 *  stays on price. Absent = price. */
export interface ReplaySignals { metric: string; highMeansCheap: boolean; signals: ArrayLike<number>[] }

/** Every row on one date. The analysis sees bars up to the date and no further. */
export function replayDate(mode: ReplayMode, names: string[], series: ScannerPoint[][], date: string, sig?: ReplaySignals): ReplayDay {
  const rows: number[] = [];
  const at = series.map((p) => barAt(p, date));
  const push = (dir: number, f: number, b: any, move: number | null | undefined) =>
    rows.push(dir, f, tradeHitOf(b) ?? NaN, b?.n ?? 0, Math.abs(move ?? 0));
  if (mode === "singles") {
    series.forEach((p, k) => {
      if (at[k] < 0) return;
      const f = moveFrom(p, at[k]);
      if (f == null) return;
      const cut = at[k] + 1;
      const best = at[k] >= 249
        ? (sig
          ? analyzeTicker(p.slice(0, cut), names[k], { signal: Array.prototype.slice.call(sig.signals[k], 0, cut) as number[], metric: sig.metric, highMeansCheap: sig.highMeansCheap })
          : analyzeTicker(p.slice(0, cut), names[k]))?.bestNow
        : null;
      const dir = best?.direction === "long" ? 1 : best?.direction === "short" ? -1 : 0;
      push(dir, f, best?.bucket, best?.expectedMove20dPct);
    });
  } else {
    for (let a = 0; a < series.length; a++) {
      if (at[a] < 0) continue;
      const fa = moveFrom(series[a], at[a]);
      if (fa == null) continue;
      const cutA = series[a].slice(0, at[a] + 1);
      for (let b = a + 1; b < series.length; b++) {
        if (at[b] < 0) continue;
        const fb = moveFrom(series[b], at[b]);
        if (fb == null) continue;
        const best = analyzePairSignals(cutA, series[b].slice(0, at[b] + 1), names[a], names[b])?.bestNow;
        const dir = best?.direction === "long_ratio" ? 1 : best?.direction === "short_ratio" ? -1 : 0;
        if (dir) push(dir, ((1 + fa / 100) / (1 + fb / 100) - 1) * 100, best!.bucket, best!.expectedMove20dPct);
      }
    }
  }
  return { date, rows: Float32Array.from(rows) };
}

export interface ReplayStat {
  dates: number;
  trades: number;
  /** Mean of each date's average move in the trade's direction, %. */
  mean: number;
  se: number;
  t: number | null;
  /** Share of trades that made money, averaged by date, %. */
  won: number;
  early: number | null;
  late: number | null;
}

export type ReplayVerdict = "few" | "none" | "pass";

export interface ReplaySummary {
  rule: ReplayStat;
  all: ReplayStat;
  verdict: ReplayVerdict;
  /** Chance of a t this high with no real edge, before allowing for tries. */
  p: number | null;
  tries: number;
}

type DateTally = { sum: number; won: number; n: number };

function statOf(perDate: DateTally[]): ReplayStat {
  const means = perDate.map((d) => d.sum / d.n);
  const k = means.length;
  const mean = k ? means.reduce((s, v) => s + v, 0) / k : 0;
  const se = k > 1 ? Math.sqrt(means.reduce((s, v) => s + (v - mean) ** 2, 0) / (k - 1) / k) : 0;
  const half = k >> 1;
  const avg = (v: number[]) => (v.length ? v.reduce((s, x) => s + x, 0) / v.length : null);
  return {
    dates: k,
    trades: perDate.reduce((s, d) => s + d.n, 0),
    mean,
    se,
    t: se > 0 ? mean / se : null,
    won: k ? (perDate.reduce((s, d) => s + d.won / d.n, 0) / k) * 100 : 0,
    early: avg(means.slice(0, half)),
    late: avg(means.slice(half)),
  };
}

/** One-sided chance of a t this high by luck (Student's t, normal approximation). */
export function tailP(t: number, df: number): number {
  const z = (t * (1 - 1 / (4 * df))) / Math.sqrt(1 + (t * t) / (2 * df));
  const x = Math.abs(z) / Math.SQRT2;
  const u = 1 / (1 + 0.3275911 * x);
  const erfc = u * (0.254829592 + u * (-0.284496736 + u * (1.421413741 + u * (-1.453152027 + u * 1.061405429)))) * Math.exp(-x * x);
  return z >= 0 ? erfc / 2 : 1 - erfc / 2;
}

/** The rule's picks on every date, against all rows with a direction. Each rule
 *  tried makes a lucky pass likelier, so the bar is 5% split across the tries. */
export function summarizeReplay(days: ReplayDay[], mode: ReplayMode, rule: ScannerPairAlertRule, tries = 1): ReplaySummary {
  const picked: DateTally[] = [];
  const all: DateTally[] = [];
  const tally = (rets: number[]): DateTally => ({ sum: rets.reduce((s, v) => s + v, 0), won: rets.filter((v) => v > 0).length, n: rets.length });
  for (const { rows } of days) {
    let bench = 0;
    if (mode === "singles") {
      let s = 0, c = 0;
      for (let i = 0; i < rows.length; i += STRIDE) { s += rows[i + 1]; c++; }
      if (c < REPLAY_MIN_SINGLES) continue;
      bench = s / c;
    }
    const scored: { score: number; ret: number }[] = [];
    const rets: number[] = [];
    for (let i = 0; i < rows.length; i += STRIDE) {
      const dir = rows[i];
      if (!dir) continue;
      const ret = dir * (rows[i + 1] - bench);
      rets.push(ret);
      const worked = rows[i + 2];
      const score = scannerPairAlertScore({ n: rows[i + 3], tradeHit20d: Number.isNaN(worked) ? null : worked, expectedMove20dPct: rows[i + 4] }, rule);
      if (score != null) scored.push({ score, ret });
    }
    if (rets.length) all.push(tally(rets));
    const kept = scored.sort((a, b) => b.score - a.score).slice(0, rule.top).map((x) => x.ret);
    if (kept.length) picked.push(tally(kept));
  }
  const r = statOf(picked);
  const p = r.t != null && r.dates > 1 ? tailP(r.t, r.dates - 1) : null;
  const verdict: ReplayVerdict =
    r.dates < REPLAY_MIN_DATES ? "few" :
    p != null && p < 0.05 / Math.max(1, tries) && (r.early ?? 0) > 0 && (r.late ?? 0) > 0 ? "pass" :
    "none";
  return { rule: r, all: statOf(all), verdict, p, tries };
}
