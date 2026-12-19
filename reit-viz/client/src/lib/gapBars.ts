// Gap Analysis bar loader (docs/gap-analysis-plan.md P1): one symbol or an A/B
// pair → GapBars at hourly / daily / weekly / monthly.
//
//  - daily:   adjusted OHLC (O/H/L scaled by adjClose ÷ close), workbook first
//             with the Yahoo fallback (fetchDailyAnySymbol), so the active data
//             mode and off-workbook names both work.
//  - weekly / monthly: aggregated from adjusted daily; a period still forming
//             at the end (or at the as-of) is dropped — no lookahead.
//  - hourly:  /api/intraday 60m bars, RAW prices (ex-dividend drops show up as
//             gaps; the engine flags them from the ticker's ex-div dates).
//             Keys/dates/hours are US Eastern, so sessions split correctly.
//  - pairs:   ratio open = oA/oB, close = cA/cB (true prints). The ratio has no
//             true high/low: "close" fill rule uses max/min(open, close) of each
//             bar; "bound" adds the best case hA/lB and lA/hB.
import { fetchDailyAnySymbol, isMonthComplete } from "@/lib/mtfData";
import { fetchIntradayBars, type IntradayBar } from "@/lib/fetchIntradayBars";
import { fetchCalendarDates } from "@/lib/eventSources";
import { periodKey } from "@/lib/chartFrequency";
import { splitPairSymbol } from "@/lib/pairSymbol";
import { adjustedDailyBars } from "@/lib/gapFillEngine";
import type { GapBars, GapFreq, NameMeta } from "@/lib/gapAnalysis";

export type PairFill = "close" | "bound";

export interface GapLoadOpts {
  asOf?: string;
  pairFill: PairFill;
}

const MIN_BARS: Record<GapFreq, number> = { hourly: 100, daily: 60, weekly: 30, monthly: 24 };
const HOURLY_DAYS = 3650;

const fin = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

/** Upper-case a leg unless it's a (case-sensitive) basket id. */
const normLeg = (s: string) => (s.startsWith("BASKET:") ? s : s.toUpperCase());

export function parsePair(symbol: string): { a: string; b: string } | null {
  const legs = splitPairSymbol(symbol);
  if (!legs) return null;
  const a = normLeg(legs[0]), b = normLeg(legs[1]);
  return a && b && a !== b ? { a, b } : null;
}

// ── Eastern time for hourly bars ──
let etFmt: Intl.DateTimeFormat | null = null;
function etParts(ts: number): { date: string; hour: number; minute: number } {
  if (!etFmt) etFmt = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
  const p: Record<string, string> = {};
  for (const x of etFmt.formatToParts(new Date(ts * 1000))) p[x.type] = x.value;
  return { date: `${p.year}-${p.month}-${p.day}`, hour: Number(p.hour) % 24, minute: Number(p.minute) };
}

async function dailyBars(sym: string): Promise<GapBars | null> {
  const d = await fetchDailyAnySymbol(sym).catch(() => null);
  if (!d || !d.dates.length) return null;
  const adj = d.adjCloses.length === d.dates.length ? d.adjCloses : d.closes;
  return adjustedDailyBars({ ...d, adjCloses: adj });
}

function ratioBar(ao: number, ah: number, al: number, ac: number, bo: number, bh: number, bl: number, bc: number, fill: PairFill) {
  if (!(ac > 0) || !(bc > 0)) return null;
  const c = ac / bc;
  const o = ao > 0 && bo > 0 ? ao / bo : NaN;
  let hi = fin(o) ? Math.max(o, c) : c, lo = fin(o) ? Math.min(o, c) : c;
  if (fill === "bound" && ah > 0 && bl > 0 && al > 0 && bh > 0) { hi = Math.max(hi, ah / bl); lo = Math.min(lo, al / bh); }
  return { o, h: hi, l: lo, c };
}

function pairDaily(A: GapBars, B: GapBars, fill: PairFill): GapBars {
  const idx = new Map(B.dates.map((d, i) => [d, i]));
  const out: GapBars = { freq: "daily", keys: [], dates: [], opens: [], highs: [], lows: [], closes: [], volumes: null, isPair: true };
  for (let i = 0; i < A.dates.length; i++) {
    const j = idx.get(A.dates[i]);
    if (j === undefined) continue;
    const r = ratioBar(A.opens[i], A.highs[i], A.lows[i], A.closes[i], B.opens[j], B.highs[j], B.lows[j], B.closes[j], fill);
    if (!r) continue;
    out.keys.push(A.dates[i]); out.dates.push(A.dates[i]);
    out.opens.push(r.o); out.highs.push(r.h); out.lows.push(r.l); out.closes.push(r.c);
  }
  return out;
}

function cutAsOf(b: GapBars, asOf?: string): GapBars {
  if (!asOf) return b;
  let n = b.dates.length;
  while (n > 0 && b.dates[n - 1] > asOf) n--;
  if (n === b.dates.length) return b;
  return {
    ...b, keys: b.keys.slice(0, n), dates: b.dates.slice(0, n), hours: b.hours?.slice(0, n),
    opens: b.opens.slice(0, n), highs: b.highs.slice(0, n), lows: b.lows.slice(0, n), closes: b.closes.slice(0, n),
    volumes: b.volumes ? b.volumes.slice(0, n) : b.volumes,
  };
}

/** Weekly / monthly OHLC from daily (first open, max high, min low, last close, summed volume). */
export function aggregateBars(d: GapBars, freq: "weekly" | "monthly"): GapBars {
  const out: GapBars = { freq, keys: [], dates: [], opens: [], highs: [], lows: [], closes: [], volumes: d.volumes ? [] : null, isPair: d.isPair };
  let cur = "";
  for (let i = 0; i < d.dates.length; i++) {
    const k = periodKey(d.dates[i], freq);
    const last = out.closes.length - 1;
    if (k === cur && last >= 0) {
      out.dates[last] = d.dates[i]; out.keys[last] = d.dates[i];
      if (!fin(out.opens[last]) && fin(d.opens[i])) out.opens[last] = d.opens[i];
      out.highs[last] = Math.max(out.highs[last], d.highs[i]);
      out.lows[last] = Math.min(out.lows[last], d.lows[i]);
      out.closes[last] = d.closes[i];
      if (out.volumes && d.volumes) out.volumes[last] += d.volumes[i] || 0;
    } else {
      cur = k;
      out.dates.push(d.dates[i]); out.keys.push(d.dates[i]);
      out.opens.push(d.opens[i]); out.highs.push(d.highs[i]); out.lows.push(d.lows[i]); out.closes.push(d.closes[i]);
      if (out.volumes && d.volumes) out.volumes.push(d.volumes[i] || 0);
    }
  }
  // Drop a trailing period still forming (weekly: must end on a Friday; monthly: no weekday left).
  const n = out.dates.length;
  if (n) {
    const lastD = out.dates[n - 1];
    const complete = freq === "monthly" ? isMonthComplete(lastD) : new Date(lastD + "T00:00:00Z").getUTCDay() === 5;
    if (!complete) {
      for (const k of ["keys", "dates", "opens", "highs", "lows", "closes"] as const) (out[k] as any[]).pop();
      out.volumes?.pop();
    }
  }
  return out;
}

export function hourlyFromBars(bars: IntradayBar[], withVolume: boolean): GapBars {
  const out: GapBars = { freq: "hourly", keys: [], dates: [], hours: [], opens: [], highs: [], lows: [], closes: [], volumes: withVolume ? [] : null };
  for (const b of bars) {
    if (!(b.close > 0)) continue;
    const p = etParts(b.time);
    // The key is the bar's New York moment; its date is its session day (an ASX bar at 23:00 UTC is the next day's).
    out.keys.push(`${p.date} ${String(p.hour).padStart(2, "0")}:${String(p.minute).padStart(2, "0")}`);
    out.dates.push(b.day ?? p.date); out.hours!.push(p.hour);
    out.opens.push(b.open); out.highs.push(b.high); out.lows.push(b.low); out.closes.push(b.close);
    if (out.volumes) out.volumes.push(b.volume || 0);
  }
  return out;
}

async function hourlyBars(symbol: string, pair: { a: string; b: string } | null, fill: PairFill): Promise<GapBars | null> {
  if (!pair) {
    const bars = await fetchIntradayBars(symbol, "60m", HOURLY_DAYS).catch(() => [] as IntradayBar[]);
    return bars.length ? hourlyFromBars(bars, true) : null;
  }
  const [hA, hB] = await Promise.all([
    fetchIntradayBars(pair.a, "60m", HOURLY_DAYS).catch(() => [] as IntradayBar[]),
    fetchIntradayBars(pair.b, "60m", HOURLY_DAYS).catch(() => [] as IntradayBar[]),
  ]);
  const byTime = new Map(hB.map((x) => [x.time, x]));
  const merged: IntradayBar[] = [];
  for (const x of hA) {
    const y = byTime.get(x.time);
    if (!y) continue;
    const r = ratioBar(x.open, x.high, x.low, x.close, y.open, y.high, y.low, y.close, fill);
    if (!r) continue;
    merged.push({ time: x.time, open: r.o, high: r.h, low: r.l, close: r.c, volume: 0, ...(x.day ? { day: x.day } : {}) });
  }
  if (!merged.length) return null;
  const g = hourlyFromBars(merged, false);
  g.isPair = true;
  return g;
}

async function calendar(legs: string[]): Promise<{ earnings: string[]; exDiv: string[] }> {
  const cals = await Promise.all(legs.filter((l) => !l.startsWith("BASKET:")).map((l) => fetchCalendarDates(l).catch(() => null)));
  const e = new Set<string>(), x = new Set<string>();
  for (const c of cals) { if (!c) continue; c.earnings.forEach((d) => e.add(d)); c.ex_dividend.forEach((d) => x.add(d)); }
  return { earnings: [...e].sort(), exDiv: [...x].sort() };
}

/** Bars for one symbol ("O", "SPY", or "O/NNN") at `freq`, or why it was skipped. */
export async function loadGapBars(symbol: string, freq: GapFreq, opts: GapLoadOpts): Promise<{ bars: GapBars; meta: Omit<NameMeta, "name"> } | { skip: string }> {
  const pair = parsePair(symbol);
  if (symbol.includes("/") && !pair) return { skip: "bad pair symbol" };
  let bars: GapBars | null;
  if (freq === "hourly") {
    bars = await hourlyBars(symbol, pair, opts.pairFill);
    if (!bars) return { skip: "no hourly data" };
  } else {
    if (pair) {
      const [A, B] = await Promise.all([dailyBars(pair.a), dailyBars(pair.b)]);
      if (!A) return { skip: `no price data for ${pair.a}` };
      if (!B) return { skip: `no price data for ${pair.b}` };
      bars = pairDaily(A, B, opts.pairFill);
    } else {
      bars = await dailyBars(symbol);
      if (!bars) return { skip: "no price data" };
    }
  }
  bars = cutAsOf(bars, opts.asOf);
  if (freq === "weekly" || freq === "monthly") bars = aggregateBars(bars, freq);
  const n = bars.closes.length;
  if (n < MIN_BARS[freq]) return { skip: `only ${n} ${freq} bars (need ${MIN_BARS[freq]})` };
  const cal = await calendar(pair ? [pair.a, pair.b] : [symbol.toUpperCase()]);
  bars.earningsDates = cal.earnings;
  // Adjusted daily-based bars carry no ex-div drop; only raw hourly bars need the dates.
  bars.exDivDates = freq === "hourly" ? cal.exDiv : [];
  return { bars, meta: { sym: pair ? `${pair.a}/${pair.b}` : symbol.toUpperCase(), lastClose: bars.closes[n - 1], lastKey: bars.keys[n - 1], bars: n, firstDate: bars.dates[0] } };
}
