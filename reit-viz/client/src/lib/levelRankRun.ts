// Level Proximity Rank — per-stock detection (worker + inline fallback).
// Levels at bar m come only from bars ≤ m: S/R + trendlines from
// computeKeyTechnicals on the trailing `window`, the Fibonacci swing of the
// trailing `fibLookback`, and gaps not yet filled by m.
import { computeKeyTechnicals, trendlineValueAt } from "@/lib/keyTechnicals";
import { computeFibSwing, FIB_RETRACEMENTS } from "@/lib/fibAnalysis";
import { atrSeries, detectGaps, type GapEvent } from "@/lib/gapAnalysis";
import { monthEndIdx } from "@/lib/signalRank";
import { pointFrom, type Level, type LRCfg, type LRPoint, type LRTicker } from "@/lib/levelRank";

export interface LRBars { ticker: string; dates: string[]; opens: number[]; highs: number[]; lows: number[]; closes: number[]; /** Dividend-adjusted closes (forward returns). */ adj: number[] }

export function levelsAt(b: LRBars, m: number, cfg: LRCfg, gaps: GapEvent[]): Level[] {
  const out: Level[] = [];
  const close = b.closes[m];
  const s = Math.max(0, m - cfg.window + 1);
  const kinds = new Set(cfg.kinds);
  if (kinds.has("sr") || kinds.has("trendline")) {
    const sl = { dates: b.dates.slice(s, m + 1), closes: b.closes.slice(s, m + 1), highs: b.highs.slice(s, m + 1), lows: b.lows.slice(s, m + 1), opens: b.opens.slice(s, m + 1) };
    const kt = computeKeyTechnicals(sl, { kinds: [...(kinds.has("sr") ? ["level" as const] : []), ...(kinds.has("trendline") ? ["trendline" as const] : [])], levelsPerSide: 3 });
    for (const lv of [...kt.levels.support, ...kt.levels.resistance]) out.push({ price: lv.price, kind: "sr", label: "S/R" });
    const last = sl.closes.length - 1;
    for (const tl of kt.diagonals) {
      if (tl.broken) continue;
      const p = trendlineValueAt(tl, last);
      if (Number.isFinite(p) && p > 0) out.push({ price: p, kind: "trendline", label: `${tl.kind === "support" ? "Support" : "Resistance"} trendline` });
    }
  }
  if (kinds.has("fib")) {
    const fs = Math.max(0, m - cfg.fibLookback + 1);
    const sw = computeFibSwing(b.highs.slice(fs, m + 1), b.lows.slice(fs, m + 1), b.dates.slice(fs, m + 1), cfg.fibLookback);
    if (sw) {
      const range = sw.swingHigh - sw.swingLow;
      for (const r of FIB_RETRACEMENTS) {
        const p = sw.direction === "up" ? sw.swingHigh - range * r : sw.swingLow + range * r;
        out.push({ price: p, kind: "fib", label: `Fib ${r}` });
      }
    }
  }
  if (kinds.has("gap")) {
    for (const g of gaps) {
      if (g.i > m || g.i < m - cfg.window) continue;
      const filledBy = g.barsToFill == null ? Infinity : g.i + g.barsToFill;
      if (g.filled && filledBy <= m) continue;
      out.push({ price: g.fillLevel, kind: "gap", label: `Gap ${g.dir} ${g.date}` });
    }
  }
  return out.filter((l) => Number.isFinite(l.price) && l.price > 0 && Math.abs(l.price - close) / close <= cfg.maxDistPct);
}

export function computeLevelTicker(b: LRBars, cfg: LRCfg): LRTicker | null {
  const n = b.closes.length;
  if (n < 300) return null;
  const atr = atrSeries(b.highs, b.lows, b.closes, 14);
  const gaps = cfg.kinds.includes("gap")
    ? detectGaps(b.ticker, { freq: "daily", keys: b.dates, dates: b.dates, opens: b.opens, highs: b.highs, lows: b.lows, closes: b.closes }, { type: "open", minPct: cfg.gapMinPct, minAtr: 0, hourlyMode: "session", includeExDiv: false, horizons: [5] })
    : [];
  const at = (m: number): LRPoint & { levels: Level[] } => {
    const lv = levelsAt(b, m, cfg, gaps);
    let lo = Infinity, hi = -Infinity; for (let i = Math.max(0, m - 251); i <= m; i++) { if (b.lows[i] < lo) lo = b.lows[i]; if (b.highs[i] > hi) hi = b.highs[i]; }
    const fwd = m + cfg.h < n && b.adj[m] > 0 && b.adj[m + cfg.h] > 0 ? Math.log(b.adj[m + cfg.h] / b.adj[m]) * 100 : null;
    return { ...pointFrom(lv, b.dates[m].slice(0, 7), m, b.dates[m], b.closes[m], atr[m] ?? 0, lo, hi, fwd, cfg), levels: lv };
  };
  const since = n - 1 - Math.round(cfg.years * 252) - cfg.h;
  const months = monthEndIdx(b.dates).filter((m) => m >= Math.max(300, since) && m < n - 1).map((m) => { const { levels: _l, ...p } = at(m); return p; });
  return { ticker: b.ticker, now: at(n - 1), months };
}
