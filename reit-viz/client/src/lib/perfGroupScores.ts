// Per-view scores + walk-forward checks for the Performance group calls (docs/perf-group-calls-plan.md).
// Pure — runs in workers/perfGroupValidate.worker.ts and in the golden tests.
//
// Inputs are each scope name's EXCESS bars (name ÷ the equal-weight rest of the scope,
// lib/excessBars), so every score is already relative: a market-wide month is never a call.
import { barsPricing } from "@shared/seasonalCourse";
import { groupScoreCalls, type GSMeta, type GSStatus } from "./groupScoreCalls";

export type Bars = { date: string; close: number }[];

const MM = (m: number) => String(m).padStart(2, "0");
/** Excess % return of one name over calendar month m (1–12) of year y (first bar on / after the 1st). */
function monthReturn(rf: (s: string, e: string) => number | null, y: number, m: number): number | null {
  const s = `${y}-${MM(m)}-01`, e = m === 12 ? `${y + 1}-01-01` : `${y}-${MM(m + 1)}-01`;
  return rf(s, e);
}

/** Month-of-year table per name: rets[year][month-1] (NaN when unpriced). */
export interface MonthTable { years: number[]; rets: Map<number, number[]> }
export function monthTable(bars: Bars): MonthTable {
  const { years, returnFor } = barsPricing(bars);
  const rets = new Map<number, number[]>();
  for (const y of years) rets.set(y, Array.from({ length: 12 }, (_, i) => { const r = monthReturn(returnFor, y, i + 1); return r == null || !Number.isFinite(r) ? NaN : r; }));
  return { years, rets };
}

/** A name's average excess return in month m over `years` (needs ≥ minYears priced years). */
export function monthScore(t: MonthTable, m: number, years: number[], minYears: number): number {
  const xs = years.map((y) => t.rets.get(y)?.[m - 1]).filter((x): x is number => x !== undefined && Number.isFinite(x));
  return xs.length >= minYears ? xs.reduce((a, b) => a + b, 0) / xs.length : NaN;
}

/** Scores for the panel: month m over every complete year before the current one. */
export function monthlyScores(barsBy: Record<string, Bars>, m: number, minYears = 5, asOfYear = new Date().getFullYear()): Map<string, number> {
  const out = new Map<string, number>();
  for (const [t, b] of Object.entries(barsBy)) {
    const tb = monthTable(b);
    const v = monthScore(tb, m, tb.years.filter((y) => y < asOfYear || (y === asOfYear && m < new Date().getMonth() + 1)), minYears);
    if (Number.isFinite(v)) out.set(t, v);
  }
  return out;
}

// ── Walk-forward (generic result shape for every view) ───────────────────────

export interface PGOutcome { n: number; hit: number; mean: number; t: number | null }
export interface PGValidateResult {
  view: string;
  checks: number;
  first: string;
  last: string;
  /** Labels of the two placebos, in column order. */
  placebos: [string, string];
  byStatus: Record<"call" | "lean", { real: PGOutcome; p1: PGOutcome; p2: PGOutcome }>;
  examples: { date: string; level: string; group: string; direction: string; outcome: number }[];
}

export function outcomeStat(byDate: Map<string, number[]>): PGOutcome {
  const all = [...byDate.values()].flat();
  if (!all.length) return { n: 0, hit: NaN, mean: NaN, t: null };
  const per = [...byDate.values()].filter((v) => v.length).map((v) => v.reduce((a, b) => a + b, 0) / v.length);
  let t: number | null = null;
  if (per.length >= 5) {
    const m = per.reduce((a, b) => a + b, 0) / per.length;
    const sd = Math.sqrt(per.reduce((a, b) => a + (b - m) ** 2, 0) / (per.length - 1));
    t = sd > 0 ? m / (sd / Math.sqrt(per.length)) : null;
  }
  return { n: all.length, hit: (all.filter((x) => x > 0).length / all.length) * 100, mean: all.reduce((a, b) => a + b, 0) / all.length, t };
}

export interface MonthlyValidateInput { bars: Record<string, Bars>; metas: GSMeta[]; scope: string[]; levels: string[]; minYears?: number; permutations?: number }

/**
 * Monthly: for each month m of each year Y, score every name on month m over years < Y only,
 * make the calls, and score each on the group's mean excess return in month m of year Y
 * (signed by direction). Placebos: (1) the same calls made with the scores of month m+6
 * ("wrong month" — month-of-year effects should beat it); (2) a random same-size group.
 */
export function validateMonthly(p: MonthlyValidateInput, onProgress?: (d: number, t: number) => void): PGValidateResult {
  const minYears = p.minYears ?? 5;
  const names = p.scope.filter((t) => p.bars[t]?.length);
  const tables = new Map(names.map((t) => [t, monthTable(p.bars[t])]));
  const allYears = [...new Set(names.flatMap((t) => tables.get(t)!.years))].sort((a, b) => a - b);
  const metaBy = new Map(p.metas.map((m) => [m.ticker, m]));
  let seed = 4242; const rand = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
  const lastY = allYears[allYears.length - 1];
  const checks: [number, number][] = [];
  for (const Y of allYears) for (let m = 1; m <= 12; m++) {
    const prior = allYears.filter((y) => y < Y);
    if (prior.length < minYears + 1) continue;
    if (Y === lastY && m >= new Date().getMonth() + 1) continue; // outcome not complete
    checks.push([Y, m]);
  }
  const buckets = { call: { real: new Map<string, number[]>(), p1: new Map<string, number[]>(), p2: new Map<string, number[]>() }, lean: { real: new Map<string, number[]>(), p1: new Map<string, number[]>(), p2: new Map<string, number[]>() } };
  const examples: PGValidateResult["examples"] = [];
  const push = (mp: Map<string, number[]>, k: string, v: number) => { const a = mp.get(k) ?? []; a.push(v); mp.set(k, a); };
  const groupOutcome = (members: string[], Y: number, m: number) => {
    const xs = members.map((t) => tables.get(t)!.rets.get(Y)?.[m - 1]).filter((x): x is number => x !== undefined && Number.isFinite(x));
    return xs.length >= Math.max(2, Math.ceil(members.length / 2)) ? xs.reduce((a, b) => a + b, 0) / xs.length : null;
  };
  const callsFor = (Y: number, mScore: number) => {
    const prior = allYears.filter((y) => y < Y);
    const sc = new Map<string, number>();
    for (const t of names) { const v = monthScore(tables.get(t)!, mScore, prior, minYears); if (Number.isFinite(v)) sc.set(t, v); }
    return groupScoreCalls(sc, p.metas, names, { levels: p.levels, permutations: p.permutations ?? 300 }).rows.filter((r) => r.status === "call" || r.status === "lean");
  };
  let done = 0;
  for (const [Y, m] of checks) {
    const key = `${Y}-${MM(m)}`;
    for (const [rows, which] of [[callsFor(Y, m), "real"], [callsFor(Y, ((m + 5) % 12) + 1), "p1"]] as const) {
      for (const r of rows) {
        const members = names.filter((t) => metaBy.get(t)?.[r.level] === r.group);
        const sign = r.direction === "out" ? 1 : -1;
        const o = groupOutcome(members, Y, m);
        if (o === null) continue;
        const b = buckets[r.status as "call" | "lean"];
        push(b[which], key, sign * o);
        if (which === "real") {
          const pool = names.slice();
          for (let i = pool.length - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); [pool[i], pool[j]] = [pool[j], pool[i]]; }
          const rg = groupOutcome(pool.slice(0, members.length), Y, m);
          if (rg !== null) push(b.p2, key, sign * rg);
          if (r.status === "call") examples.push({ date: key, level: r.level, group: r.group, direction: r.direction, outcome: sign * o });
        }
      }
    }
    onProgress?.(++done, checks.length);
  }
  return {
    view: "monthly", checks: checks.length,
    first: checks.length ? `${checks[0][0]}-${MM(checks[0][1])}` : "", last: checks.length ? `${checks[checks.length - 1][0]}-${MM(checks[checks.length - 1][1])}` : "",
    placebos: ["Wrong month (scores of month +6)", "Random group, same month"],
    byStatus: {
      call: { real: outcomeStat(buckets.call.real), p1: outcomeStat(buckets.call.p1), p2: outcomeStat(buckets.call.p2) },
      lean: { real: outcomeStat(buckets.lean.real), p1: outcomeStat(buckets.lean.p1), p2: outcomeStat(buckets.lean.p2) },
    },
    examples: examples.slice(-12),
  };
}

export type { GSStatus };
