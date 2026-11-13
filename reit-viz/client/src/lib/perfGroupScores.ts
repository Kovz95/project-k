// Per-view scores + walk-forward checks for the Performance group calls (docs/perf-group-calls-plan.md).
// Pure — runs in workers/perfGroupValidate.worker.ts and in the golden tests.
//
// Inputs are each scope name's EXCESS bars (name ÷ the equal-weight rest of the scope,
// lib/excessBars), so every score is already relative: a market-wide month is never a call.
import { barsPricing } from "@shared/seasonalCourse";
import { groupScoreCalls, type GSMeta, type GSStatus } from "./groupScoreCalls";
import { buildReturnTable, forecastAt, calendarPlacebo, yearAxis, doyIndex } from "@shared/seasonalRank";
import { isoAddDays } from "@shared/seasonalScan";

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

// ── P2: Seasonal Rank ────────────────────────────────────────────────────────

export interface SRScoreOpts { horizonDays: number; minYears: number; lookback: number; shrinkK: number }

/** Every name's point-in-time seasonal score (shrunk t of its EXCESS return over the next
 *  horizon, prior years only — shared/seasonalRank forecastAt) as of `iso`. */
export function seasonalRankScores(barsBy: Record<string, Bars>, iso: string, o: SRScoreOpts): Map<string, number> {
  const list = Object.entries(barsBy);
  const axis = yearAxis(list.map(([, b]) => b));
  const out = new Map<string, number>();
  for (const [t, b] of list) {
    const st = forecastAt(buildReturnTable(b, o.horizonDays, axis), iso, o);
    if (st.score != null && Number.isFinite(st.score)) out.set(t, st.score);
  }
  return out;
}

export interface SRValidateInput extends SRScoreOpts { bars: Record<string, Bars>; metas: GSMeta[]; scope: string[]; levels: string[]; permutations?: number }

/**
 * Seasonal Rank: on the 1st and 15th of every month, score every name from prior years only,
 * make the calls, and score each on the group's mean excess return over the next horizon
 * (the same span table — the realised year). Placebos: (1) the same procedure on
 * calendar-rotated tables (shared/seasonalRank calendarPlacebo — breaks MM-DD alignment, the only
 * thing seasonality is); (2) a random same-size group.
 */
export function validateSeasonalRank(p: SRValidateInput, onProgress?: (d: number, t: number) => void): PGValidateResult {
  const names = p.scope.filter((t) => p.bars[t]?.length);
  const axis = yearAxis(names.map((t) => p.bars[t]));
  const tables = new Map(names.map((t) => [t, buildReturnTable(p.bars[t], p.horizonDays, axis)]));
  const placebo = new Map(names.map((t, i) => [t, calendarPlacebo(tables.get(t)!, 97 + i)]));
  const metaBy = new Map(p.metas.map((m) => [m.ticker, m]));
  let seed = 777; const rand = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
  const lastDate = names.reduce((m, t) => { const b = p.bars[t]; const d = b[b.length - 1].date; return d > m ? d : m; }, "");
  const checks: string[] = [];
  for (let y = axis.firstYear + p.minYears + 1; y <= axis.lastYear; y++) for (let m = 1; m <= 12; m++) for (const d of [1, 15]) {
    const iso = `${y}-${MM(m)}-${String(d).padStart(2, "0")}`;
    if (isoAddDays(iso, p.horizonDays + 7) < lastDate) checks.push(iso);
  }
  // Non-overlapping: keep checks at least one horizon apart (overlapping spans share outcomes
  // and inflate t).
  for (let i = checks.length - 1, keep: string[] = [], last = ""; i >= -1; i--) {
    if (i === -1) { checks.splice(0, checks.length, ...keep.reverse()); break; }
    if (!last || isoAddDays(checks[i], p.horizonDays) <= last) { keep.push(checks[i]); last = checks[i]; }
  }
  const outcomeOf = (t: string, iso: string) => {
    const tb = tables.get(t)!; const yi = +iso.slice(0, 4) - tb.firstYear;
    const v = yi >= 0 && yi < tb.Y ? tb.R[doyIndex(iso) * tb.Y + yi] : NaN;
    return Number.isFinite(v) ? v : null;
  };
  const groupOutcome = (members: string[], iso: string) => {
    const xs = members.map((t) => outcomeOf(t, iso)).filter((x): x is number => x !== null);
    return xs.length >= Math.max(2, Math.ceil(members.length / 2)) ? xs.reduce((a, b) => a + b, 0) / xs.length : null;
  };
  const scoresAt = (src: Map<string, any>, iso: string) => {
    const sc = new Map<string, number>();
    for (const t of names) { const st = forecastAt(src.get(t), iso, p); if (st.score != null && Number.isFinite(st.score)) sc.set(t, st.score); }
    return sc;
  };
  const buckets = { call: { real: new Map<string, number[]>(), p1: new Map<string, number[]>(), p2: new Map<string, number[]>() }, lean: { real: new Map<string, number[]>(), p1: new Map<string, number[]>(), p2: new Map<string, number[]>() } };
  const push = (mp: Map<string, number[]>, k: string, v: number) => { const a = mp.get(k) ?? []; a.push(v); mp.set(k, a); };
  const examples: PGValidateResult["examples"] = [];
  let done = 0;
  for (const iso of checks) {
    for (const [src, which] of [[tables, "real"], [placebo, "p1"]] as const) {
      const rows = groupScoreCalls(scoresAt(src, iso), p.metas, names, { levels: p.levels, permutations: p.permutations ?? 300 }).rows.filter((r) => r.status === "call" || r.status === "lean");
      for (const r of rows) {
        const members = names.filter((t) => metaBy.get(t)?.[r.level] === r.group);
        const sign = r.direction === "out" ? 1 : -1;
        const o = groupOutcome(members, iso);
        if (o === null) continue;
        const b = buckets[r.status as "call" | "lean"];
        push(b[which], iso, sign * o);
        if (which === "real") {
          const pool = names.slice();
          for (let i = pool.length - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); [pool[i], pool[j]] = [pool[j], pool[i]]; }
          const rg = groupOutcome(pool.slice(0, members.length), iso);
          if (rg !== null) push(b.p2, iso, sign * rg);
          if (r.status === "call") examples.push({ date: iso, level: r.level, group: r.group, direction: r.direction, outcome: sign * o });
        }
      }
    }
    onProgress?.(++done, checks.length);
  }
  return {
    view: "seasonal-rank", checks: checks.length, first: checks[0] ?? "", last: checks[checks.length - 1] ?? "",
    placebos: ["Calendar-rotated history", "Random group, same dates"],
    byStatus: {
      call: { real: outcomeStat(buckets.call.real), p1: outcomeStat(buckets.call.p1), p2: outcomeStat(buckets.call.p2) },
      lean: { real: outcomeStat(buckets.lean.real), p1: outcomeStat(buckets.lean.p1), p2: outcomeStat(buckets.lean.p2) },
    },
    examples: examples.slice(-12),
  };
}

// ── P3: Periods / Quarterly (momentum) ───────────────────────────────────────

/** Last bar index with date ≤ iso (−1 when none). */
function idxAtOrBefore(b: Bars, iso: string): number {
  let lo = 0, hi = b.length - 1, ans = -1;
  while (lo <= hi) { const m = (lo + hi) >> 1; if (b[m].date <= iso) { ans = m; lo = m + 1; } else hi = m - 1; }
  return ans;
}
/** % change of bars from index i0 to i1 (null when out of range / unpriced). */
function chg(b: Bars, i0: number, i1: number): number | null {
  if (i0 < 0 || i1 >= b.length || i1 <= i0) return null;
  const a = b[i0].close, c = b[i1].close;
  return a > 0 && c > 0 ? (c / a - 1) * 100 : null;
}

/** Trailing excess return over `bars` trading days as of the last bar (or `iso`). */
export function momentumScores(barsBy: Record<string, Bars>, lookbackBars: number, iso?: string): Map<string, number> {
  const out = new Map<string, number>();
  for (const [t, b] of Object.entries(barsBy)) {
    const i = iso ? idxAtOrBefore(b, iso) : b.length - 1;
    const r = chg(b, i - lookbackBars, i);
    if (r !== null && Number.isFinite(r)) out.set(t, r);
  }
  return out;
}

export interface MomentumValidateInput { bars: Record<string, Bars>; metas: GSMeta[]; scope: string[]; levels: string[]; lookbackBars: number; permutations?: number }

/**
 * Momentum: at every month-end, score each name on its trailing excess return over the lookback,
 * make the calls, and score each on the group's mean excess return over the NEXT lookback
 * (does leadership persist?). Placebos: (1) the same call scored six months later (126 bars on —
 * is the group just always ahead?); (2) a random same-size group.
 */
export function validateMomentum(p: MomentumValidateInput, onProgress?: (d: number, t: number) => void): PGValidateResult {
  const names = p.scope.filter((t) => p.bars[t]?.length);
  const L = p.lookbackBars, SHIFT = 126;
  const metaBy = new Map(p.metas.map((m) => [m.ticker, m]));
  let seed = 31337; const rand = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
  // Month-end check dates on the longest name's calendar, with room for the forward window.
  const ref = names.reduce((best, t) => (p.bars[t].length > (p.bars[best]?.length ?? 0) ? t : best), names[0]);
  const cal = ref ? p.bars[ref].map((x) => x.date) : [];
  // Non-overlapping: checks one forward window (L bars) apart — overlapping forward windows
  // share outcomes and inflate t (pure noise gave t 3.0 with monthly checks at L = 63).
  const checks: string[] = [];
  for (let i = L + 252; i + L < cal.length; i += L) checks.push(cal[i]);
  const fwd = (t: string, iso: string, shift: number) => { const b = p.bars[t]; const i = idxAtOrBefore(b, iso); return i < 0 ? null : chg(b, i + shift, i + shift + L); };
  const groupFwd = (members: string[], iso: string, shift: number) => {
    const xs = members.map((t) => fwd(t, iso, shift)).filter((x): x is number => x !== null && Number.isFinite(x));
    return xs.length >= Math.max(2, Math.ceil(members.length / 2)) ? xs.reduce((a, b) => a + b, 0) / xs.length : null;
  };
  const buckets = { call: { real: new Map<string, number[]>(), p1: new Map<string, number[]>(), p2: new Map<string, number[]>() }, lean: { real: new Map<string, number[]>(), p1: new Map<string, number[]>(), p2: new Map<string, number[]>() } };
  const push = (mp: Map<string, number[]>, k: string, v: number) => { const a = mp.get(k) ?? []; a.push(v); mp.set(k, a); };
  const examples: PGValidateResult["examples"] = [];
  let done = 0;
  for (const iso of checks) {
    const sub: Record<string, Bars> = {};
    for (const t of names) sub[t] = p.bars[t];
    const rows = groupScoreCalls(momentumScores(sub, L, iso), p.metas, names, { levels: p.levels, permutations: p.permutations ?? 300 }).rows.filter((r) => r.status === "call" || r.status === "lean");
    for (const r of rows) {
      const members = names.filter((t) => metaBy.get(t)?.[r.level] === r.group);
      const sign = r.direction === "out" ? 1 : -1;
      const o = groupFwd(members, iso, 0);
      if (o === null) continue;
      const b = buckets[r.status as "call" | "lean"];
      push(b.real, iso, sign * o);
      const sh = groupFwd(members, iso, SHIFT);
      if (sh !== null) push(b.p1, iso, sign * sh);
      const pool = names.slice();
      for (let i = pool.length - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); [pool[i], pool[j]] = [pool[j], pool[i]]; }
      const rg = groupFwd(pool.slice(0, members.length), iso, 0);
      if (rg !== null) push(b.p2, iso, sign * rg);
      if (r.status === "call") examples.push({ date: iso, level: r.level, group: r.group, direction: r.direction, outcome: sign * o });
    }
    onProgress?.(++done, checks.length);
  }
  return {
    view: "momentum", checks: checks.length, first: checks[0] ?? "", last: checks[checks.length - 1] ?? "",
    placebos: ["Same call, six months later", "Random group, same dates"],
    // checks are one lookback apart (non-overlapping outcomes)
    byStatus: {
      call: { real: outcomeStat(buckets.call.real), p1: outcomeStat(buckets.call.p1), p2: outcomeStat(buckets.call.p2) },
      lean: { real: outcomeStat(buckets.lean.real), p1: outcomeStat(buckets.lean.p1), p2: outcomeStat(buckets.lean.p2) },
    },
    examples: examples.slice(-12),
  };
}
