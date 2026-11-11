// Technical Strength Rank — one 0–100 score per stock from the trend engines the
// app already has, all point-in-time:
//   · Trend Template C1–C7 met, daily and weekly (lib/trendTemplate);
//   · relative strength: the IBD-style weighted 3/6/9/12-month return (rsScore),
//     as a percentile across the scope ON THAT DATE (the page's C8 is today-only);
//   · MA slope state (lib/maSlope Schmitt trigger): EMA50 daily, EMA10 weekly;
//   · timeframe agreement: how many of D/W/M close above a rising MA.
// Weekly/monthly bars are stamped with their last trading day, so at a past date
// only bars stamped on or before it are used — no partial-period look-ahead.
// Pure: per-stock series here (worker), cross-sectional scoring + Validate on the page.
import { trendTemplateHistory, toFrameBars, type TrendBar } from "@/lib/trendTemplate";
import { computeMaSlopeSeries, defaultMaSlopeParams } from "@/lib/maSlope";
import { monthEndIdx } from "@/lib/signalRank";
import { spearman, neweyWestT } from "@/lib/pairRank";

export type CompKey = "ttD" | "ttW" | "rs" | "slopeD" | "slopeW" | "mtf";
export const COMPONENTS: Array<{ k: CompKey; label: string; weight: number; hint: string }> = [
  { k: "ttD", label: "Trend Template D", weight: 25, hint: "Minervini C1–C7 met on daily bars (of 7)." },
  { k: "ttW", label: "Trend Template W", weight: 15, hint: "C1–C7 met on weekly bars (of 7)." },
  { k: "rs", label: "Relative strength", weight: 20, hint: "Weighted 3/6/9/12-month return, percentile across the scope on that date." },
  { k: "slopeD", label: "MA slope D", weight: 10, hint: "EMA50 slope state (Schmitt trigger): rising = 1, falling = 0." },
  { k: "slopeW", label: "MA slope W", weight: 10, hint: "Weekly EMA10 slope state." },
  { k: "mtf", label: "Timeframes up", weight: 20, hint: "Of daily / weekly / monthly: how many close above a rising MA (SMA50 D, SMA10 W, SMA10 M)." },
];

export interface StrPoint {
  ym: string; date: string;
  ttD: number | null; ttW: number | null;
  slopeD: 1 | -1 | 0; slopeW: 1 | -1 | 0;
  /** Timeframes up (0–3) and how many could be graded. */
  mtf: number | null;
  /** rsScore raw (fraction). */
  rsRaw: number | null;
  /** Forward log return over h bars, % (adjusted). */
  fwd: number | null;
}
export interface StrTicker { ticker: string; now: StrPoint; months: StrPoint[] }
export interface StrBars { ticker: string; dates: string[]; closes: number[]; highs: number[]; lows: number[] }

const sma = (v: number[], p: number) => { const o: (number | null)[] = new Array(v.length).fill(null); let s = 0; for (let i = 0; i < v.length; i++) { s += v[i]; if (i >= p) s -= v[i - p]; if (i >= p - 1) o[i] = s / p; } return o; };
/** Last index with dates[k] ≤ d (dates ascending), −1 if none. */
const atOrBefore = (dates: string[], d: string) => { let lo = 0, hi = dates.length; while (lo < hi) { const m = (lo + hi) >> 1; if (dates[m] <= d) lo = m + 1; else hi = m; } return lo - 1; };
function slopeStates(closes: number[], period: number): Array<1 | -1 | 0> {
  const s = computeMaSlopeSeries(closes, defaultMaSlopeParams("EMA", period));
  const out: Array<1 | -1 | 0> = new Array(closes.length).fill(0);
  const ev = s.events.filter((e) => e.kind === "slope").sort((a, b) => a.idx - b.idx);
  let k = 0, st: 1 | -1 | 0 = 0;
  for (let i = 0; i < closes.length; i++) { while (k < ev.length && ev[k].idx <= i) { st = ev[k].direction === "up" ? 1 : -1; k++; } out[i] = st; }
  // Before the first event the state is the slope's sign (the engine adopts it silently).
  for (let i = 0; i < closes.length && (ev.length === 0 || i < ev[0].idx); i++) { const v = s.slope[i]; out[i] = v == null ? 0 : v > 0 ? 1 : v < 0 ? -1 : 0; }
  return out;
}
const up = (c: number[], m: (number | null)[], i: number, step: number) => i >= step && m[i] != null && m[i - step] != null ? (c[i] > (m[i] as number) && (m[i] as number) > (m[i - step] as number)) : null;

export function computeStrength(b: StrBars, h: number, years: number): StrTicker | null {
  const n = b.closes.length;
  if (n < 300) return null;
  const bars: TrendBar[] = b.dates.map((t, i) => ({ time: t, close: b.closes[i], high: b.highs[i], low: b.lows[i] }));
  const ttD = trendTemplateHistory(bars, "daily");
  const wk = toFrameBars(bars, "weekly"), mo = toFrameBars(bars, "monthly");
  const wDates = wk.map((x) => x.time), mDates = mo.map((x) => x.time);
  const ttW = trendTemplateHistory(wk, "weekly");
  const wC = wk.map((x) => x.close), mC = mo.map((x) => x.close);
  const slD = slopeStates(b.closes, 50), slW = slopeStates(wC, 10);
  const smaD = sma(b.closes, 50), smaW = sma(wC, 10), smaM = sma(mC, 10);
  const at = (m: number): StrPoint => {
    const d = b.dates[m];
    // Completed weekly / monthly bars only (stamped ≤ d); today's reading includes the current one.
    const wi = atOrBefore(wDates, d), mi = atOrBefore(mDates, d);
    const ups = [up(b.closes, smaD, m, 5), wi >= 0 ? up(wC, smaW, wi, 1) : null, mi >= 0 ? up(mC, smaM, mi, 1) : null].filter((x): x is boolean => x !== null);
    const q = 63; const r = (k: number) => (m - k * q >= 0 ? b.closes[m] / b.closes[m - k * q] - 1 : NaN);
    const rs = 0.4 * r(1) + 0.2 * r(2) + 0.2 * r(3) + 0.2 * r(4);
    return {
      ym: d.slice(0, 7), date: d, ttD: ttD[m], ttW: wi >= 0 ? ttW[wi] : null, slopeD: slD[m], slopeW: wi >= 0 ? slW[wi] : 0,
      mtf: ups.length === 3 ? ups.filter(Boolean).length : null, rsRaw: Number.isFinite(rs) ? rs : null,
      fwd: m + h < n && b.closes[m] > 0 ? Math.log(b.closes[m + h] / b.closes[m]) * 100 : null,
    };
  };
  const since = n - 1 - Math.round(years * 252) - h;
  const months = monthEndIdx(b.dates).filter((m) => m >= Math.max(260, since) && m < n - 1).map(at);
  return { ticker: b.ticker, now: at(n - 1), months };
}

// ─── cross-sectional scoring ─────────────────────────────────────────────────

export interface Scored { p: StrPoint; rsPct: number | null; comps: Record<CompKey, number | null>; score: number | null }

/** RS percentile within the group, then each component in 0–1 and the weighted composite (0–100). */
export function scoreGroup(points: StrPoint[], enabled: CompKey[]): Scored[] {
  const rs = points.map((p, i) => ({ i, v: p.rsRaw })).filter((x): x is { i: number; v: number } => x.v != null).sort((a, b) => a.v - b.v);
  const pct = new Map<number, number>();
  rs.forEach((x, r) => pct.set(x.i, rs.length > 1 ? (r / (rs.length - 1)) * 100 : 50));
  const W = new Map(COMPONENTS.map((c) => [c.k, c.weight]));
  return points.map((p, i) => {
    const comps: Record<CompKey, number | null> = {
      ttD: p.ttD == null ? null : p.ttD / 7, ttW: p.ttW == null ? null : p.ttW / 7, rs: pct.has(i) ? pct.get(i)! / 100 : null,
      slopeD: p.slopeD === 0 ? null : p.slopeD > 0 ? 1 : 0, slopeW: p.slopeW === 0 ? null : p.slopeW > 0 ? 1 : 0, mtf: p.mtf == null ? null : p.mtf / 3,
    };
    let s = 0, w = 0;
    for (const k of enabled) { const v = comps[k]; if (v == null) continue; s += v * W.get(k)!; w += W.get(k)!; }
    // Need at least 60% of the enabled weight to call it a score.
    const tot = enabled.reduce((a, k) => a + W.get(k)!, 0);
    return { p, rsPct: pct.get(i) ?? null, comps, score: tot > 0 && w >= 0.6 * tot ? (s / w) * 100 : null };
  });
}

export interface StrTest { k: CompKey | "score"; ic: number | null; t: number | null; hit: number | null; tmb: number | null; tmbT: number | null; months: number }
export interface StrValidate { tests: StrTest[]; decisions: number; months: number }

/** Month-end cross-sectional IC of the composite and of each component alone. */
export function validateStrength(rows: StrTicker[], enabled: CompKey[], h: number): StrValidate {
  const by = new Map<string, StrPoint[]>();
  for (const r of rows) for (const p of r.months) if (p.fwd != null) (by.get(p.ym) ?? by.set(p.ym, []).get(p.ym)!).push(p);
  const yms = [...by.keys()].sort();
  const lag = Math.max(0, Math.ceil(h / 21) - 1);
  const keys: Array<CompKey | "score"> = ["score", ...COMPONENTS.map((c) => c.k)];
  const acc = new Map(keys.map((k) => [k, { ics: [] as number[], tmb: [] as number[] }]));
  let decisions = 0;
  for (const ym of yms) {
    const pts = by.get(ym)!; decisions += pts.length;
    const sc = scoreGroup(pts, enabled);
    for (const k of keys) {
      // Ties (e.g. TT counts) are fine for Spearman; top/bottom thirds by sorted order.
      const c = sc.map((x) => ({ s: k === "score" ? x.score : x.comps[k], f: x.p.fwd! })).filter((x): x is { s: number; f: number } => x.s != null);
      if (c.length < 8) continue;
      const ic = spearman(c.map((x) => x.s), c.map((x) => x.f)); if (ic != null) acc.get(k)!.ics.push(ic);
      const srt = [...c].sort((a, b) => b.s - a.s), q = Math.max(1, Math.floor(srt.length / 3));
      const mean = (v: typeof c) => v.reduce((a, x) => a + x.f, 0) / v.length;
      acc.get(k)!.tmb.push(mean(srt.slice(0, q)) - mean(srt.slice(srt.length - q)));
    }
  }
  const st = (v: number[]) => ({ mean: v.length ? v.reduce((a, x) => a + x, 0) / v.length : null, t: v.length >= 3 ? neweyWestT(v, lag) : null, hit: v.length ? (v.filter((x) => x > 0).length / v.length) * 100 : null });
  const tests = keys.map((k) => { const a = st(acc.get(k)!.ics), b = st(acc.get(k)!.tmb); return { k, ic: a.mean, t: a.t, hit: a.hit, tmb: b.mean, tmbT: b.t, months: acc.get(k)!.ics.length }; });
  return { tests, decisions, months: yms.length };
}
