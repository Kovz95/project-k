// Level Proximity Rank — per-stock detection (worker + inline fallback).
// Levels at bar m come only from bars ≤ m: S/R + trendlines from
// computeKeyTechnicals on the trailing `window`, the Fibonacci swing of the
// trailing `fibLookback`, and gaps not yet filled by m.
import { computeKeyTechnicals, trendlineValueAt } from "@/lib/keyTechnicals";
import { finishRuleForDates, formingCount } from "@shared/formingPeriod";
import { detectGaps, type GapEvent } from "@/lib/gapAnalysis";
import { atrSeries, fibLevelsAt, highestSeries, lowestSeries, majorLevelsAt, majorReadsAt, majorSeries, type FibRead, type MajorSeries } from "@/lib/engine/charts";
import { monthEndIdx } from "@/lib/signalRank";
import { lrBars, pointFrom, type Level, type LRCfg, type LRPoint, type LRTicker } from "@/lib/levelRank";
import { majorWhy, type MajorSide } from "@/lib/majorLevels";
import { barKey } from "@shared/barMode";

export interface LRBars { ticker: string; dates: string[]; opens: number[]; highs: number[]; lows: number[]; closes: number[]; /** Dividend-adjusted closes (forward returns). */ adj: number[] }

/** Weekly OHLC bars (Monday-based weeks): open = first, high = max, low = min, close / adj = last;
 *  dated the week's last trading day. */
export function weeklyLRBars(b: LRBars): LRBars {
  const out: LRBars = { ticker: b.ticker, dates: [], opens: [], highs: [], lows: [], closes: [], adj: [] };
  let key = Number.NaN;
  for (let i = 0; i < b.dates.length; i++) {
    const k = barKey(b.dates[i].slice(0, 10), "weekly");
    if (k !== key) {
      key = k;
      out.dates.push(b.dates[i]); out.opens.push(b.opens[i]); out.highs.push(b.highs[i]); out.lows.push(b.lows[i]); out.closes.push(b.closes[i]); out.adj.push(b.adj[i]);
      continue;
    }
    const j = out.dates.length - 1;
    out.dates[j] = b.dates[i];
    if (b.highs[i] > out.highs[j]) out.highs[j] = b.highs[i];
    if (b.lows[i] < out.lows[j]) out.lows[j] = b.lows[i];
    out.closes[j] = b.closes[i]; out.adj[j] = b.adj[i];
  }
  // Finished weeks only (F1, shared/formingPeriod.ts): the week still forming is left out, as an alert leaves it.
  if (out.dates.length && formingCount(out.dates[out.dates.length - 1].slice(0, 10), "weekly", finishRuleForDates(b.dates.slice(-60)))) {
    for (const a of [out.dates, out.opens, out.highs, out.lows, out.closes, out.adj] as unknown[][]) a.pop();
  }
  return out;
}

/** `fibs`: the Fibonacci swings already read (fibLevelsAt), else read here for bar m. */
export function levelsAt(b: LRBars, m: number, cfg: LRCfg, gaps: GapEvent[], fibs?: Map<number, FibRead>): Level[] {
  const out: Level[] = [];
  const close = b.closes[m];
  const window = lrBars(cfg.window, cfg), fibLookback = lrBars(cfg.fibLookback, cfg);
  const s = Math.max(0, m - window + 1);
  const kinds = new Set(cfg.kinds);
  if (kinds.has("sr") || kinds.has("trendline")) {
    const sl = { dates: b.dates.slice(s, m + 1), closes: b.closes.slice(s, m + 1), highs: b.highs.slice(s, m + 1), lows: b.lows.slice(s, m + 1), opens: b.opens.slice(s, m + 1) };
    const kt = computeKeyTechnicals(sl, { kinds: [...(kinds.has("sr") ? ["level" as const] : []), ...(kinds.has("trendline") ? ["trendline" as const] : [])], levelsPerSide: 3, asOfDate: b.dates[m].slice(0, 10) });
    for (const lv of [...kt.levels.support, ...kt.levels.resistance]) out.push({ price: lv.price, kind: "sr", label: "S/R" });
    const last = sl.closes.length - 1;
    for (const tl of kt.diagonals) {
      if (tl.broken) continue;
      const p = trendlineValueAt(tl, last);
      if (Number.isFinite(p) && p > 0) out.push({ price: p, kind: "trendline", label: `${tl.kind === "support" ? "Support" : "Resistance"} trendline` });
    }
  }
  if (kinds.has("fib")) {
    // The swing over the last fibLookback bars and its retracements, the engine's (fib_levels).
    const f = (fibs ?? fibLevelsAt(b, fibLookback, [m])).get(m);
    for (const l of f?.levels ?? []) if (l.kind === "retracement") out.push({ price: l.price, kind: "fib", label: `Fib ${l.ratio}` });
  }
  if (kinds.has("gap")) {
    for (const g of gaps) {
      if (g.i > m || g.i < m - window) continue;
      const filledBy = g.barsToFill == null ? Infinity : g.i + g.barsToFill;
      if (g.filled && filledBy <= m) continue;
      out.push({ price: g.fillLevel, kind: "gap", label: `Gap ${g.dir} ${g.date}` });
    }
  }
  return out.filter((l) => Number.isFinite(l.price) && l.price > 0 && Math.abs(l.price - close) / close <= cfg.maxDistPct);
}

/** A point's two sides read from the major levels at bar m. */
function majorPoint(s: MajorSeries, m: number, p: LRPoint, since: string): LRPoint & { levels: Level[] } {
  const q = majorLevelsAt(s, m);
  if (!q) return { ...p, levels: [] };
  const date = (i: number) => String(s.bars.times[i]);
  const side = (x: MajorSide | null): LRPoint["sup"] => x && {
    price: x.price, distPct: x.distPct, distAtr: x.distAtr, confluence: [],
    turns: x.turns.length, lastTurn: x.turns.length ? date(x.turns[x.turns.length - 1]) : undefined,
    also: majorWhy({ turns: [], sources: x.sources }, since), why: majorWhy(x, since),
  };
  const { support, resistance } = q;
  return {
    ...p, sup: side(support), res: side(resistance), upDown: q.upDown,
    pos: support && resistance ? (q.close - support.price) / (resistance.price - support.price) : null,
    levels: q.levels.map((l) => ({ price: l.price, kind: "major", label: majorWhy(l, since) })),
  };
}

export function computeLevelTicker(b0: LRBars, cfg: LRCfg): LRTicker | null {
  if (b0.closes.length < 300) return null;
  const weekly = cfg.bars === "weekly";
  const b = weekly ? weeklyLRBars(b0) : b0;
  const n = b.closes.length;
  const h = lrBars(cfg.h, cfg), year = lrBars(252, cfg), warm = lrBars(300, cfg);
  const atr = atrSeries(b.highs, b.lows, b.closes, 14);
  const gaps = cfg.kinds.includes("gap")
    ? detectGaps(b.ticker, { freq: weekly ? "weekly" : "daily", keys: b.dates, dates: b.dates, opens: b.opens, highs: b.highs, lows: b.lows, closes: b.closes }, { type: "open", minPct: cfg.gapMinPct, minAtr: 0, hourlyMode: "session", includeExDiv: false, horizons: [lrBars(5, cfg)] })
    : [];
  const major = cfg.mode === "major" ? majorSeries({ times: b.dates, highs: b.highs, lows: b.lows, closes: b.closes }, cfg.minTurns ? { minTurns: cfg.minTurns } : {}) : null;
  const since = b.dates[0].slice(0, 4);
  const from = n - 1 - Math.round(cfg.years * year) - h;
  const ends = monthEndIdx(b.dates).filter((m) => m >= Math.max(warm, from) && m < n - 1);
  // Every bar read at once: one engine call for the Fibonacci swings, one for the major levels.
  const fibs = !major && cfg.kinds.includes("fib") ? fibLevelsAt(b, lrBars(cfg.fibLookback, cfg), [...ends, n - 1]) : undefined;
  if (major) majorReadsAt(major, [...ends, n - 1]);
  // The trailing year's low and high (the bars so far before a year): the engine's.
  const yearLo = lowestSeries(b.lows, year, { partial: true }), yearHi = highestSeries(b.highs, year, { partial: true });
  const at = (m: number): LRPoint & { levels: Level[] } => {
    const lo = yearLo[m] ?? Infinity, hi = yearHi[m] ?? -Infinity;
    const fwd = m + h < n && b.adj[m] > 0 && b.adj[m + h] > 0 ? Math.log(b.adj[m + h] / b.adj[m]) * 100 : null;
    const lv = major ? [] : levelsAt(b, m, cfg, gaps, fibs);
    const p = pointFrom(lv, b.dates[m].slice(0, 7), m, b.dates[m], b.closes[m], atr[m] ?? 0, lo, hi, fwd, cfg);
    return major ? majorPoint(major, m, p, since) : { ...p, levels: lv };
  };
  const months = ends.map((m) => { const { levels: _l, ...p } = at(m); return p; });
  return { ticker: b.ticker, now: at(n - 1), months, since };
}
