// Your HARSI pullback's test (docs/long-short-candidates-plan.md §14.3, fixed 2026-12-22 before the first run): on
// every week's last session, which charts are in the setup, and how they did over the next 21 and 63 sessions. Names on
// their own (against the equal-weight mean of every name), and every ordered pair (the ratio's own move). Pure but for
// the engine, which the caller turns on. The runner is scripts/study-harsi-setup.ts.
import type { OhlcBar } from "../client/src/lib/indicators";
import { lastIndexOn, pairInput, readingAt, setupScore, setupSeries, singleInput, type SetupInput, type SetupReading } from "../client/src/lib/harsiSetup";
import { neweyWestT } from "../client/src/lib/pairRankStats";
import { weekNumber } from "../shared/periodBars";

export const HARSI_RULE = {
  horizons: [21, 63] as const,
  /** Newey-West lags: the weeks a horizon's outcomes overlap. */
  lag: { 21: 4, 63: 13 } as Record<number, number>,
  /** The first date: 10 names with a reading. */
  minNames: 10,
  /** A chart's bar counts for a date when it is within this many sessions of it. */
  stale: 5,
  /** A verdict needs this many dates with a chart in the setup. */
  minDates: 40,
  /** The verdict's horizon. */
  judged: 63,
};

export type Kind = "names" | "pairs";
export type Which = "setup" | "weekly";
export type HSide = "long" | "short";
export const KINDS: Kind[] = ["names", "pairs"];
export const WHICH: Which[] = ["setup", "weekly"];
export const SIDES: HSide[] = ["long", "short"];

/** The week's last session on the axis (the next date is in another week), with h sessions after it. */
export function weekEnds(dates: readonly string[], h: number): number[] {
  const out: number[] = [];
  for (let t = 0; t + 1 < dates.length && t + h + 1 < dates.length; t++) if (weekNumber(dates[t + 1]) !== weekNumber(dates[t])) out.push(t);
  return out;
}

/** A chart read at axis day `day`: its bar index, or -1 when it has none within `stale` sessions (`floor` = the axis
 *  day that many sessions before). */
export function barAt(days: readonly string[], day: string, floor: string): number {
  const i = lastIndexOn(days, day);
  return i >= 0 && days[i] >= floor ? i : -1;
}

/** The reading at bar i: its week is finished when the next bar is in another week; the last bar's is (the axis day
 *  read is a week's last session). */
export function studyReading(s: ReturnType<typeof setupSeries>, i: number): SetupReading | null {
  return readingAt(s, i, true);
}

/** Close-to-close return from the bar after i to h bars after that. */
export function forward(closes: ArrayLike<number>, i: number, h: number): number {
  const a = closes[i + 1], b = closes[i + 1 + h];
  return a > 0 && b > 0 ? b / a - 1 : NaN;
}

export const inSetup = (r: SetupReading, side: HSide, which: Which): boolean => {
  const x = side === "long" ? r.long : r.short;
  return which === "setup" ? x.setup : x.parts.pulled && x.parts.turning && x.parts.trend;
};

/** Per date: the sum, count and wins of one row's outcomes. */
export class Acc {
  sum: Float64Array;
  n: Int32Array;
  wins = 0;
  total = 0;
  constructor(dates: number) {
    this.sum = new Float64Array(dates);
    this.n = new Int32Array(dates);
  }
  add(d: number, x: number) {
    this.sum[d] += x;
    this.n[d]++;
    this.total++;
    if (x > 0) this.wins++;
  }
  /** Each date's mean (NaN = none in the setup). */
  means(): number[] {
    return Array.from(this.sum, (s, d) => (this.n[d] ? s / this.n[d] : NaN));
  }
}

export interface HSummary {
  /** Dates with a chart in the setup. */
  dates: number;
  first: string;
  last: string;
  /** Setups counted (chart × date), the share that beat 0, per date in the setup. */
  setups: number;
  hit: number;
  perDate: number;
  mean: number;
  t: number | null;
  mean1: number;
  t1: number | null;
  mean2: number;
  t2: number | null;
}

export type HVerdict = "has worked" | "worked backwards" | "too rare to test" | "no record either way";

const meanOf = (a: number[]) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : NaN);

export function summarizeSeries(dates: readonly string[], xs: readonly number[], lag: number, setups = 0, wins = 0): HSummary {
  const ok = xs.map((x, k) => ({ x, d: dates[k] })).filter((r) => Number.isFinite(r.x));
  const v = ok.map((r) => r.x);
  const half = Math.floor(v.length / 2);
  return {
    dates: v.length, first: ok[0]?.d ?? "", last: ok[ok.length - 1]?.d ?? "",
    setups, hit: setups ? wins / setups : NaN, perDate: v.length ? setups / v.length : NaN,
    mean: meanOf(v), t: neweyWestT(v, lag),
    mean1: meanOf(v.slice(0, half)), t1: neweyWestT(v.slice(0, half), lag),
    mean2: meanOf(v.slice(half)), t2: neweyWestT(v.slice(half), lag),
  };
}

export function harsiVerdict(s: HSummary): HVerdict {
  if (s.dates < HARSI_RULE.minDates) return "too rare to test";
  if (s.t1 != null && s.t2 != null && s.t1 >= 2 && s.t2 >= 2) return "has worked";
  if (s.t1 != null && s.t2 != null && s.t1 <= -2 && s.t2 <= -2) return "worked backwards";
  return "no record either way";
}

/** Rank correlation (average ranks for ties); null with fewer than 5 pairs of values or no spread. */
export function spearman(a: readonly number[], b: readonly number[]): number | null {
  const n = a.length;
  if (n < 5) return null;
  const rank = (x: readonly number[]) => {
    const idx = x.map((v, i) => [v, i] as const).sort((p, q) => p[0] - q[0]);
    const r = new Array<number>(n);
    for (let i = 0; i < n; ) {
      let j = i;
      while (j + 1 < n && idx[j + 1][0] === idx[i][0]) j++;
      for (let k = i; k <= j; k++) r[idx[k][1]] = (i + j) / 2;
      i = j + 1;
    }
    return r;
  };
  const ra = rank(a), rb = rank(b);
  const ma = meanOf(ra), mb = meanOf(rb);
  let sab = 0, saa = 0, sbb = 0;
  for (let i = 0; i < n; i++) { sab += (ra[i] - ma) * (rb[i] - mb); saa += (ra[i] - ma) ** 2; sbb += (rb[i] - mb) ** 2; }
  return saa > 0 && sbb > 0 ? sab / Math.sqrt(saa * sbb) : null;
}

export interface StudyRowH {
  kind: Kind;
  side: HSide;
  which: Which;
  h: number;
  summary: HSummary;
  verdict: HVerdict | null;
}

export interface StudyResultH {
  names: number;
  pairs: number;
  dates: number;
  from: string;
  to: string;
  rows: StudyRowH[];
  /** The score's rank correlation with the names' outcomes, per horizon. */
  ic: { h: number; summary: HSummary }[];
}

export interface StudyInputH {
  /** The workbook's date axis. */
  dates: string[];
  names: string[];
  /** Each name's own daily bars. */
  bars: OhlcBar[][];
  /** Read pairs too (every ordered pair). */
  pairs?: boolean;
  onProgress?: (m: string) => void;
}

const key = (k: Kind, side: HSide, which: Which, h: number) => `${k}|${side}|${which}|${h}`;

export function runHarsiStudy(input: StudyInputH): StudyResultH {
  const { dates, names, bars } = input;
  const H = HARSI_RULE.horizons;
  const hMax = Math.max(...H);
  const ends0 = weekEnds(dates, hMax);
  const floor = (t: number) => dates[Math.max(0, t - HARSI_RULE.stale)];

  // Names first: their readings fix the first date (10 with a reading).
  const nameRead = names.map((_, i) => {
    const input0: SetupInput = singleInput(bars[i]);
    const s = setupSeries(input0);
    const closes = Float64Array.from(input0.daily, (b) => b.close);
    return ends0.map((t) => {
      const j = barAt(s.days, dates[t], floor(t));
      if (j < 0) return null;
      const r = studyReading(s, j);
      return r ? { r, f: H.map((h) => forward(closes, j, h)) } : null;
    });
  });
  const firstK = ends0.findIndex((_, k) => nameRead.filter((x) => x[k]).length >= HARSI_RULE.minNames);
  const ends = firstK < 0 ? [] : ends0.slice(firstK);
  const endDates = ends.map((t) => dates[t]);
  const D = ends.length;
  const acc = new Map<string, Acc>();
  const A = (k: Kind, side: HSide, which: Which, h: number) => {
    const id = key(k, side, which, h);
    let a = acc.get(id);
    if (!a) acc.set(id, (a = new Acc(D)));
    return a;
  };
  const icSeries = H.map(() => new Array<number>(D).fill(NaN));

  for (let d = 0; d < D; d++) {
    const k0 = d + firstK;
    H.forEach((h, hi) => {
      const rets = nameRead.map((x) => x[k0]?.f[hi]).filter((x): x is number => Number.isFinite(x));
      if (!rets.length) return;
      const bench = meanOf(rets);
      const sc: number[] = [], ex: number[] = [];
      for (const x of nameRead) {
        const v = x[k0];
        if (!v || !Number.isFinite(v.f[hi])) continue;
        const excess = v.f[hi] - bench;
        for (const side of SIDES) for (const which of WHICH) {
          if (inSetup(v.r, side, which)) A("names", side, which, h).add(d, side === "long" ? excess : -excess);
        }
        sc.push(setupScore(v.r));
        ex.push(excess);
      }
      const ic = spearman(sc, ex);
      if (ic !== null) icSeries[hi][d] = ic;
    });
  }
  input.onProgress?.(`${names.length} names read on ${D} week-ends`);

  let pairs = 0;
  if (input.pairs !== false && D) {
    const t0 = Date.now();
    for (let a = 0; a < names.length; a++) {
      for (let b = 0; b < names.length; b++) {
        if (a === b) continue;
        const inp = pairInput(bars[a], bars[b]);
        if (inp.daily.length < 60) continue;
        pairs++;
        const s = setupSeries(inp);
        const closes = Float64Array.from(inp.daily, (x) => x.close);
        for (let d = 0; d < D; d++) {
          const t = ends[d];
          const j = barAt(s.days, dates[t], floor(t));
          if (j < 0) continue;
          const r = studyReading(s, j);
          if (!r) continue;
          H.forEach((h) => {
            const f = forward(closes, j, h);
            if (!Number.isFinite(f)) return;
            const lr = Math.log(1 + f);
            for (const side of SIDES) for (const which of WHICH) {
              if (inSetup(r, side, which)) A("pairs", side, which, h).add(d, side === "long" ? lr : -lr);
            }
          });
        }
      }
      if ((a + 1) % 10 === 0) input.onProgress?.(`pairs: ${a + 1} of ${names.length} numerators, ${((Date.now() - t0) / 1000).toFixed(0)} s`);
    }
  }

  const rows: StudyRowH[] = [];
  for (const kind of input.pairs === false ? (["names"] as Kind[]) : KINDS) for (const side of SIDES) for (const which of WHICH) for (const h of H) {
    const a = acc.get(key(kind, side, which, h)) ?? new Acc(D);
    const summary = summarizeSeries(endDates, a.means(), HARSI_RULE.lag[h], a.total, a.wins);
    rows.push({ kind, side, which, h, summary, verdict: which === "setup" && h === HARSI_RULE.judged ? harsiVerdict(summary) : null });
  }
  return {
    names: names.length, pairs, dates: D, from: endDates[0] ?? "", to: endDates[D - 1] ?? "",
    rows,
    ic: H.map((h, hi) => ({ h, summary: summarizeSeries(endDates, icSeries[hi], HARSI_RULE.lag[h]) })),
  };
}
