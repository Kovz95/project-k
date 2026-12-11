// Which way a stock, or a pair, was pointing when a signal fired (plan step 7): Direction Ranks'
// own score, from nothing but the closes known at that moment. Pure: ./source.ts supplies prices.
import { dayKey, directionOf, LEAN_AT, weekDone } from "@/lib/directionRank";
import { weekKey } from "@/lib/pairRank";

export type Trend = "up" | "flat" | "down";
export type TrendChart = "daily" | "weekly";
/** The charts a signal is split by: the ones slower than its own, and 1W for the slowest. */
export const trendCharts = (timeframe: string): TrendChart[] => (timeframe === "hourly" ? ["daily", "weekly"] : ["weekly"]);

/** symbol: "PLD" or "PLD/BXP". null = too little history by then, or no prices. */
export type TrendOf = (symbol: string, day: string, timeframe: string, chart: TrendChart) => Trend | null;

export interface DailyCloses { dates: string[]; closes: number[] }

/** Prices that stopped longer ago than this before the fire say nothing about it. */
const STALE_DAYS = 10;

interface Series {
  dates: string[];
  days: number[];
  ln: Float64Array;
  /** Each week's key, and its last close so far. */
  weeks: number[];
  weekLn: Float64Array;
  scored: Map<string, Trend | null>;
}

function toSeries(dates: string[], ln: number[]): Series {
  const weeks: number[] = [], weekLn: number[] = [];
  dates.forEach((d, i) => {
    const k = weekKey(d);
    if (weeks[weeks.length - 1] === k) weekLn[weekLn.length - 1] = ln[i];
    else { weeks.push(k); weekLn.push(ln[i]); }
  });
  return { dates, days: dates.map(dayKey), ln: Float64Array.from(ln), weeks, weekLn: Float64Array.from(weekLn), scored: new Map() };
}

/** The last index of a sorted list that passes; −1 = none. */
function lastWhere<T>(xs: T[], ok: (x: T) => boolean): number {
  let lo = 0, hi = xs.length;
  while (lo < hi) { const m = (lo + hi) >> 1; if (ok(xs[m])) lo = m + 1; else hi = m; }
  return lo - 1;
}

export function trendReader(closesOf: (symbol: string) => DailyCloses | null): TrendOf {
  const held = new Map<string, Series | null>();
  const single = (t: string) => {
    const p = closesOf(t), out = new Map<string, number>();
    p?.dates.forEach((d, i) => { if (p.closes[i] > 0) out.set(d.slice(0, 10), Math.log(p.closes[i])); });
    return out;
  };
  const seriesOf = (symbol: string): Series | null => {
    if (held.has(symbol)) return held.get(symbol)!;
    const [a, b] = symbol.split("/"), x = single(a), y = b ? single(b) : null;
    const dates = [...x.keys()].filter((d) => !y || y.has(d)).sort();
    const s = dates.length ? toSeries(dates, dates.map((d) => x.get(d)! - (y ? y.get(d)! : 0))) : null;
    held.set(symbol, s);
    return s;
  };
  return (symbol, day, timeframe, chart) => {
    const s = seriesOf(symbol);
    if (!s) return null;
    // An hourly alert fires during the session, before that day's close exists; the others fire after it.
    const known = lastWhere(s.dates, (d) => (timeframe === "hourly" ? d < day : d <= day));
    if (known < 0 || dayKey(day) - s.days[known] > STALE_DAYS) return null;
    const end = chart === "daily" ? known : lastWhere(s.weeks, (k) => weekDone(k, s.dates[known]));
    const key = `${chart}|${end}`;
    const was = s.scored.get(key);
    if (was !== undefined) return was;
    const score = directionOf((chart === "daily" ? s.ln : s.weekLn).subarray(0, end + 1))?.score ?? null;
    const out: Trend | null = score == null ? null : score >= LEAN_AT ? "up" : score <= -LEAN_AT ? "down" : "flat";
    s.scored.set(key, out);
    return out;
  };
}
