// Level Proximity Rank — how close each stock sits to its nearest key support
// below and resistance above, from four level sources the app already draws:
// key S/R + key trendlines (lib/keyTechnicals), Fibonacci retracements of the
// trailing swing (lib/fibAnalysis convention), and unfilled gaps (lib/gapAnalysis).
// In "major" mode the levels are lib/majorLevels instead: prices the stock made a big
// turn at more than once (docs/level-distance-plan.md), however far away they are.
// Distances are in ATR(14) so a 2% move means the same thing on a quiet and a
// volatile stock. Validate re-detects the levels point-in-time at month-ends
// (trailing window only) and asks whether proximity predicts the next h bars.
// This file is pure; detection lives in lib/levelRankRun.ts.
import { spearman, neweyWestT } from "@/lib/pairRank";

export type LevelKind = "sr" | "trendline" | "fib" | "gap";
export const LEVEL_KINDS: Array<{ v: LevelKind; label: string }> = [
  { v: "sr", label: "S/R" }, { v: "trendline", label: "Trendlines" }, { v: "fib", label: "Fibonacci" }, { v: "gap", label: "Open gaps" },
];
export interface Level { price: number; kind: LevelKind | "major"; label: string }

export interface LRCfg {
  /** Forward horizon (bars) for Validate. */
  h: number;
  /** Trailing bars the S/R + trendline detectors see at each date. */
  window: number;
  /** Fibonacci swing lookback. */
  fibLookback: number;
  /** Levels further than this from the close are ignored. */
  maxDistPct: number;
  /** Smallest gap (in %) that counts as a level. */
  gapMinPct: number;
  /** Levels within this many ATRs of the nearest one count as confluence. */
  confluenceAtr: number;
  kinds: LevelKind[];
  /** Years of month-ends for Validate (detection cost scales with it). */
  years: number;
  /** Bar size (frequency plan F3 #11): weekly runs every detector, ATR and gap on weekly OHLC bars;
   *  h / window / fibLookback stay in trading days and convert to weeks (÷5). Absent = daily. */
  bars?: "daily" | "weekly";
  /** "major" = only prices that turned the stock more than once (lib/majorLevels); absent = every level. */
  mode?: "major";
  /** Major mode: turns a price needs (default 2). */
  minTurns?: number;
}
/** Trading days → bars of the run (weekly ÷5, at least 1). */
export const lrBars = (days: number, cfg: Pick<LRCfg, "bars">): number => (cfg.bars === "weekly" ? Math.max(1, Math.round(days / 5)) : days);
export const LR_DEFAULTS: LRCfg = { h: 21, window: 504, fibLookback: 252, maxDistPct: 0.15, gapMinPct: 1, confluenceAtr: 0.5, kinds: ["sr", "trendline", "fib", "gap"], years: 5 };

export interface Side {
  price: number; distPct: number; distAtr: number;
  /** Every level within `confluenceAtr` of the nearest one on this side (incl. it). */
  confluence: Level[];
  /** Major mode: how many times price turned here, when it last did, and what else the price is ("1-yr high"); `why` says both. */
  turns?: number; lastTurn?: string; also?: string; why?: string;
}
export interface LRPoint {
  ym: string; m: number; date: string; close: number; atr: number;
  sup: Side | null; res: Side | null;
  /** (close − support) / (resistance − support): 0 = on support, 1 = on resistance. */
  pos: number | null;
  /** Distance to the trailing 252-bar low / high in ATR (the no-levels control). */
  lowAtr: number | null; highAtr: number | null;
  /** Adjusted log return over the next h bars, %. */
  fwd: number | null;
  /** Major mode: % up to resistance ÷ % down to support. */
  upDown?: number | null;
}
/** `since` = first year of the history behind "highest since …". */
export interface LRTicker { since?: string; ticker: string; now: LRPoint & { levels: Level[] }; months: LRPoint[] }

/** Nearest support (≤ close) and resistance (> close) with confluence. */
export function nearestSides(levels: Level[], close: number, atr: number, confluenceAtr: number): { sup: Side | null; res: Side | null } {
  const below = levels.filter((l) => l.price <= close).sort((a, b) => b.price - a.price);
  const above = levels.filter((l) => l.price > close).sort((a, b) => a.price - b.price);
  const side = (list: Level[]): Side | null => {
    if (!list.length || !(atr > 0)) return null;
    const p = list[0].price;
    return { price: p, distPct: (Math.abs(close - p) / close) * 100, distAtr: Math.abs(close - p) / atr, confluence: list.filter((l) => Math.abs(l.price - p) <= confluenceAtr * atr) };
  };
  return { sup: side(below), res: side(above) };
}

export function pointFrom(levels: Level[], ym: string, m: number, date: string, close: number, atr: number, low252: number, high252: number, fwd: number | null, cfg: LRCfg): LRPoint {
  const { sup, res } = nearestSides(levels, close, atr, cfg.confluenceAtr);
  return {
    ym, m, date, close, atr, sup, res,
    pos: sup && res && res.price > sup.price ? (close - sup.price) / (res.price - sup.price) : null,
    lowAtr: atr > 0 ? (close - low252) / atr : null, highAtr: atr > 0 ? (high252 - close) / atr : null, fwd,
  };
}

// ─── ranking + validation ────────────────────────────────────────────────────

export type LRList = "support" | "resistance";
export type LRScoreKey = "supProx" | "resProx" | "pos" | "lowProx" | "highProx";
export const LR_TESTS: Array<{ k: LRScoreKey; label: string; read: string }> = [
  { k: "supProx", label: "Near support", read: "closer to the nearest support (in ATR) → higher score; a bounce shows as a positive IC" },
  { k: "resProx", label: "Near resistance", read: "closer to the nearest resistance → higher score; rejection = negative IC, breakout = positive" },
  { k: "pos", label: "Position in range", read: "0 on support, 1 on resistance; negative IC = bought low in the range does better" },
  { k: "lowProx", label: "Near 1-year low (control)", read: "the same test with no level engine: distance to the trailing 252-bar low" },
  { k: "highProx", label: "Near 1-year high (control)", read: "distance to the trailing 252-bar high" },
];
export function scoreOf(p: LRPoint, k: LRScoreKey): number | null {
  switch (k) {
    case "supProx": return p.sup ? -p.sup.distAtr : null;
    case "resProx": return p.res ? -p.res.distAtr : null;
    case "pos": return p.pos;
    case "lowProx": return p.lowAtr == null ? null : -p.lowAtr;
    case "highProx": return p.highAtr == null ? null : -p.highAtr;
  }
}

export interface LRTestResult { k: LRScoreKey; ic: number | null; t: number | null; hit: number | null; tmb: number | null; tmbT: number | null; months: number }
export interface LRValidate { tests: LRTestResult[]; zone: { near: number | null; rest: number | null; diff: number | null; t: number | null; months: number }; decisions: number; months: number }

/** Cross-sectional month-end tests. `zoneAtr`: "at support" = within this many ATR. */
export function validateLevels(rows: LRTicker[], h: number, zoneAtr = 0.5): LRValidate {
  const by = new Map<string, LRPoint[]>();
  for (const r of rows) for (const p of r.months) if (p.fwd != null) (by.get(p.ym) ?? by.set(p.ym, []).get(p.ym)!).push(p);
  const yms = [...by.keys()].sort();
  const lag = Math.max(0, Math.ceil(h / 21) - 1);
  const stat = (v: number[]) => ({ mean: v.length ? v.reduce((a, x) => a + x, 0) / v.length : null, t: v.length >= 3 ? neweyWestT(v, lag) : null, hit: v.length ? (v.filter((x) => x > 0).length / v.length) * 100 : null });
  const tests = LR_TESTS.map(({ k }) => {
    const ics: number[] = [], tmbs: number[] = [];
    for (const ym of yms) {
      const c = by.get(ym)!.map((p) => ({ s: scoreOf(p, k), f: p.fwd! })).filter((x): x is { s: number; f: number } => x.s != null && Number.isFinite(x.s));
      if (c.length < 8) continue;
      const ic = spearman(c.map((x) => x.s), c.map((x) => x.f)); if (ic != null) ics.push(ic);
      const srt = [...c].sort((a, b) => b.s - a.s), q = Math.max(1, Math.floor(srt.length / 3));
      const mean = (v: typeof c) => v.reduce((a, x) => a + x.f, 0) / v.length;
      tmbs.push(mean(srt.slice(0, q)) - mean(srt.slice(srt.length - q)));
    }
    const a = stat(ics), b = stat(tmbs);
    return { k, ic: a.mean, t: a.t, hit: a.hit, tmb: b.mean, tmbT: b.t, months: ics.length };
  });
  const diffs: number[] = [], nears: number[] = [], rests: number[] = [];
  for (const ym of yms) {
    const c = by.get(ym)!; const near = c.filter((p) => p.sup && p.sup.distAtr <= zoneAtr), rest = c.filter((p) => !(p.sup && p.sup.distAtr <= zoneAtr));
    if (near.length < 3 || rest.length < 3) continue;
    const mn = (v: LRPoint[]) => v.reduce((a, p) => a + p.fwd!, 0) / v.length;
    nears.push(mn(near)); rests.push(mn(rest)); diffs.push(mn(near) - mn(rest));
  }
  const d = stat(diffs);
  return { tests, zone: { near: stat(nears).mean, rest: stat(rests).mean, diff: d.mean, t: d.t, months: diffs.length }, decisions: yms.reduce((a, ym) => a + by.get(ym)!.length, 0), months: yms.length };
}
