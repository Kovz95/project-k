// "Chart says" — one ABSOLUTE up/down reading per name from its own price chart
// (docs/absolute-direction-plan.md). Every ranking in the app is relative (a name can be
// #1 of 60 and still falling with the rest); this answers the other question: is this
// stock's own chart pointing up or down?
//
// Five parts, each votes +1 / 0 / −1 (fixed up front, not fitted):
//   long      close above a RISING 200-day average (+1) / below a FALLING one (−1)
//   medium    50-day EMA slope state (lib/maSlope Schmitt trigger, its defaults)
//   weekly    weekly close above a rising 30-week average / below a falling one
//   momentum  12-month return excluding the last month, > 0 / < 0
//   structure the last trendline or MACD S/R break within 20 bars was up / down
// Score −5..+5 → Up (≥3) · Lean up (1–2) · Flat (0) · Lean down (−1..−2) · Down (≤−3).
//
// Point-in-time everywhere: the reading at bar i uses bars ≤ i only (the 30-week average
// takes the current week's bar as it stands at i; slope states and break streams are
// causal by construction), so the same series serves today's column and the backtest.
// Pure: no React, no fetch — the server's nightly job imports it.
import { computeMaSlopeSeries, defaultMaSlopeParams } from "@/lib/maSlope";
import { computeTvTrendlines } from "@/lib/tvTrendlines";
import { TrendlinesPanel, tvConfigOf } from "@/lib/trendlines";
import { computeMacdSr } from "@/lib/engine/charts";

export type DirVerdict = "up" | "leanUp" | "flat" | "leanDown" | "down";
export const DIR_VERDICTS: DirVerdict[] = ["up", "leanUp", "flat", "leanDown", "down"];
export const DIR_PARTS = ["long", "medium", "weekly", "momentum", "structure"] as const;
export type DirPart = (typeof DIR_PARTS)[number];

export interface DirBars { dates: string[]; closes: number[]; highs?: number[]; lows?: number[] }

/** Per-bar parts (−1/0/1; NaN = not enough history yet) and score (NaN until every part has history). */
export interface DirSeries {
  n: number;
  parts: Record<DirPart, Float64Array>;
  score: Float64Array;
  /** First bar with a score (−1 = none). */
  firstIdx: number;
}

/** The compact reading the nightly file stores per name. */
export interface DirReading {
  /** Score −5..+5. */
  s: number;
  /** Parts in DIR_PARTS order, "+" / "0" / "-". */
  p: string;
  /** Bars the verdict has held (1 = changed today). */
  d: number;
  /** Date of the bar read. */
  a: string;
}

export const DIR = {
  longMa: 200, longRiseBars: 20,
  slopeMa: 50,
  weeklyMa: 30, weeklyRiseWeeks: 4,
  momLong: 252, momSkip: 21,
  breakWindow: 20,
} as const;

export function verdictOf(score: number): DirVerdict {
  return score >= 3 ? "up" : score >= 1 ? "leanUp" : score <= -3 ? "down" : score <= -1 ? "leanDown" : "flat";
}

/** Monday of the date's week (UTC), as a day number — the weekly bucket. */
function weekOf(d: string): number {
  const t = Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10));
  const day = Math.floor(t / 86400000);
  return day - ((new Date(t).getUTCDay() + 6) % 7);
}

export function directionSeries(b: DirBars): DirSeries {
  const { closes, dates } = b;
  const n = Math.min(closes.length, dates.length);
  const mk = () => new Float64Array(n).fill(NaN);
  const parts = { long: mk(), medium: mk(), weekly: mk(), momentum: mk(), structure: mk() } as Record<DirPart, Float64Array>;
  const score = mk();
  const out: DirSeries = { n, parts, score, firstIdx: -1 };
  if (n < 2) return out;
  const c = closes.slice(0, n);
  const highs = b.highs && b.highs.length >= n ? b.highs.slice(0, n) : c;
  const lows = b.lows && b.lows.length >= n ? b.lows.slice(0, n) : c;

  // long: 200-day SMA, rising = above its value 20 bars back.
  const L = DIR.longMa, sma = new Float64Array(n).fill(NaN);
  let sum = 0;
  for (let i = 0; i < n; i++) {
    sum += c[i];
    if (i >= L) sum -= c[i - L];
    if (i >= L - 1) sma[i] = sum / L;
    const j = i - DIR.longRiseBars;
    if (j >= L - 1) {
      const up = sma[i] > sma[j], down = sma[i] < sma[j];
      parts.long[i] = c[i] > sma[i] && up ? 1 : c[i] < sma[i] && down ? -1 : 0;
    }
  }

  // medium: 50-day EMA slope state (state = direction of the last slope event).
  const ms = computeMaSlopeSeries(c, defaultMaSlopeParams("EMA", DIR.slopeMa), { highs, lows });
  if (ms.warmupIdx >= 0) {
    const ev = ms.events.filter((e) => e.kind === "slope").sort((a, z) => a.idx - z.idx);
    let k = 0, state = 0;
    for (let i = ms.warmupIdx; i < n; i++) {
      while (k < ev.length && ev[k].idx <= i) { state = ev[k].direction === "up" ? 1 : -1; k++; }
      parts.medium[i] = state;
    }
  }

  // weekly: 30-week SMA of weekly closes, the current week's bar = close[i] as it stands.
  const W = DIR.weeklyMa, R = DIR.weeklyRiseWeeks;
  const wc: number[] = []; // completed weeks' closes
  const wma = (endExcl: number, cur: number | null): number => {
    // average of the W weekly closes ending at completed index endExcl−1 (+ cur as the newest)
    let s = 0;
    if (cur == null) { for (let k = endExcl - W; k < endExcl; k++) s += wc[k]; }
    else { for (let k = endExcl - (W - 1); k < endExcl; k++) s += wc[k]; s += cur; }
    return s / W;
  };
  let wk = weekOf(dates[0]);
  for (let i = 0; i < n; i++) {
    const w = weekOf(dates[i]);
    if (w !== wk) { wc.push(c[i - 1]); wk = w; }
    const done = wc.length;
    if (done >= W - 1 + R) {
      const now = wma(done, c[i]);
      const then = wma(done - R + 1, null); // the 30-week average R weeks back (completed weeks)
      parts.weekly[i] = c[i] > now && now > then ? 1 : c[i] < now && now < then ? -1 : 0;
    }
  }

  // momentum: 12-1.
  for (let i = DIR.momLong; i < n; i++) {
    const r = c[i - DIR.momSkip] / c[i - DIR.momLong] - 1;
    parts.momentum[i] = r > 0 ? 1 : r < 0 ? -1 : 0;
  }

  // structure: trendline + MACD S/R break streams (both causal).
  const br: Array<{ idx: number; d: number }> = [];
  try { for (const x of computeTvTrendlines({ closes: c, highs, lows }, tvConfigOf(TrendlinesPanel)).breaks) br.push({ idx: x.idx, d: x.direction === "up" ? 1 : -1 }); } catch { /* none */ }
  try { for (const x of computeMacdSr({ highs, lows, closes: c }).breaks) br.push({ idx: x.idx, d: x.direction === "up" ? 1 : -1 }); } catch { /* none */ }
  br.sort((a, z) => a.idx - z.idx);
  let k = 0, last: { idx: number; d: number } | null = null;
  for (let i = 0; i < n; i++) {
    while (k < br.length && br[k].idx <= i) last = br[k++];
    parts.structure[i] = last && i - last.idx < DIR.breakWindow ? last.d : 0;
  }

  for (let i = 0; i < n; i++) {
    let s = 0, ok = true;
    for (const p of DIR_PARTS) { const v = parts[p][i]; if (Number.isNaN(v)) { ok = false; break; } s += v; }
    if (ok) { score[i] = s; if (out.firstIdx < 0) out.firstIdx = i; }
  }
  return out;
}

/** Bars the verdict at i has held (counting i). */
export function verdictAge(s: DirSeries, i: number): number {
  if (Number.isNaN(s.score[i])) return 0;
  const v = verdictOf(s.score[i]);
  let k = i;
  while (k - 1 >= 0 && !Number.isNaN(s.score[k - 1]) && verdictOf(s.score[k - 1]) === v) k--;
  return i - k + 1;
}

export function readingAt(s: DirSeries, dates: string[], i: number): DirReading | null {
  if (i < 0 || i >= s.n || Number.isNaN(s.score[i])) return null;
  const p = DIR_PARTS.map((k) => (s.parts[k][i] > 0 ? "+" : s.parts[k][i] < 0 ? "-" : "0")).join("");
  return { s: s.score[i], p, d: verdictAge(s, i), a: dates[i] };
}

/** Today's reading (the last bar). */
export function directionNow(b: DirBars): DirReading | null {
  const s = directionSeries(b);
  return readingAt(s, b.dates, s.n - 1);
}

// ── Labels ───────────────────────────────────────────────────────────────

export const VERDICT_LABEL: Record<DirVerdict, string> = { up: "Up", leanUp: "Lean up", flat: "Flat", leanDown: "Lean down", down: "Down" };
export const PART_LABEL: Record<DirPart, { up: string; down: string; flat: string }> = {
  long: { up: "above a rising 200-day average", down: "below a falling 200-day average", flat: "200-day trend mixed" },
  medium: { up: "50-day average turning up", down: "50-day average turning down", flat: "50-day slope not set yet" },
  weekly: { up: "above a rising 30-week average", down: "below a falling 30-week average", flat: "weekly trend mixed" },
  momentum: { up: "up over the last year (ex last month)", down: "down over the last year (ex last month)", flat: "flat over the last year" },
  structure: { up: "broke out in the last 20 days", down: "broke down in the last 20 days", flat: "no recent breakout or breakdown" },
};
export function partLines(p: string): string[] {
  return DIR_PARTS.map((k, i) => { const c = p[i]; const L = PART_LABEL[k]; return `${c === "+" ? "▲" : c === "-" ? "▼" : "·"} ${c === "+" ? L.up : c === "-" ? L.down : L.flat}`; });
}

// ── Record (does it work?) ───────────────────────────────────────────────

export interface DirObs { month: string; v: DirVerdict; r1: number | null; r3: number | null }

/** Month-end observations for one name: the verdict at each month-end bar and the next 21 / 63-bar price return. */
export function monthEndObs(s: DirSeries, dates: string[], closes: number[], since = ""): DirObs[] {
  const out: DirObs[] = [];
  for (let i = Math.max(0, s.firstIdx); i < s.n - 1; i++) {
    if (dates[i].slice(0, 7) === dates[i + 1].slice(0, 7) || dates[i] < since || Number.isNaN(s.score[i])) continue;
    const r = (h: number) => (i + h < s.n && closes[i] > 0 ? closes[i + h] / closes[i] - 1 : null);
    out.push({ month: dates[i].slice(0, 7), v: verdictOf(s.score[i]), r1: r(21), r3: r(63) });
  }
  return out;
}

export interface DirRecordH {
  /** Per verdict: observations, share that rose, mean return. */
  by: Record<DirVerdict, { n: number; rose: number; mean: number }>;
  /** All names (the base rate). */
  all: { n: number; rose: number; mean: number };
  /** Up minus Down, per month then averaged; Newey–West t. */
  spread: number; t: number; months: number;
  /** The same spread in months when the average name rose / fell. */
  spreadUpMkt: number; spreadDownMkt: number;
}
export interface DirRecord { since: string; names: number; h1: DirRecordH | null; h3: DirRecordH | null }

function nwT(xs: number[], lags: number): number {
  const m = xs.length; if (m < 6) return 0;
  const mu = xs.reduce((a, b) => a + b, 0) / m;
  const d = xs.map((x) => x - mu);
  let v = d.reduce((a, b) => a + b * b, 0) / m;
  for (let L = 1; L <= lags; L++) { let g = 0; for (let i = L; i < m; i++) g += d[i] * d[i - L]; v += 2 * (1 - L / (lags + 1)) * (g / m); }
  return v > 0 ? mu / Math.sqrt(v / m) : 0;
}

export function buildRecord(obs: DirObs[], names: number, since: string): DirRecord {
  const one = (key: "r1" | "r3", lags: number): DirRecordH | null => {
    const raw = obs.filter((o) => o[key] != null && Number.isFinite(o[key]!));
    if (raw.length < 50) return null;
    // Winsorize at the pooled 1st / 99th percentiles: one bad print (a penny stock, a
    // missed split) would otherwise swamp every mean. "Share that rose" is unaffected.
    const sorted = raw.map((o) => o[key]!).sort((a, z) => a - z);
    const lo = sorted[Math.floor(0.01 * (sorted.length - 1))], hi = sorted[Math.ceil(0.99 * (sorted.length - 1))];
    const rows = raw.map((o) => ({ ...o, [key]: Math.min(hi, Math.max(lo, o[key]!)) }));
    const agg = (xs: number[]) => ({ n: xs.length, rose: xs.length ? xs.filter((x) => x > 0).length / xs.length : 0, mean: xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0 });
    const by = Object.fromEntries(DIR_VERDICTS.map((v) => [v, agg(rows.filter((o) => o.v === v).map((o) => o[key]!))])) as DirRecordH["by"];
    const months = new Map<string, DirObs[]>();
    for (const o of rows) { const l = months.get(o.month) ?? []; l.push(o); months.set(o.month, l); }
    const sp: number[] = [], up: number[] = [], dn: number[] = [];
    for (const [, l] of [...months].sort((a, z) => a[0].localeCompare(z[0]))) {
      const u = l.filter((o) => o.v === "up").map((o) => o[key]!), d = l.filter((o) => o.v === "down").map((o) => o[key]!);
      if (!u.length || !d.length) continue;
      const s = u.reduce((a, b) => a + b, 0) / u.length - d.reduce((a, b) => a + b, 0) / d.length;
      sp.push(s);
      const mkt = l.reduce((a, o) => a + o[key]!, 0) / l.length;
      (mkt > 0 ? up : dn).push(s);
    }
    const avg = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);
    return { by, all: agg(rows.map((o) => o[key]!)), spread: avg(sp), t: nwT(sp, lags), months: sp.length, spreadUpMkt: avg(up), spreadDownMkt: avg(dn) };
  };
  return { since, names, h1: one("r1", 1), h3: one("r3", 3) };
}
