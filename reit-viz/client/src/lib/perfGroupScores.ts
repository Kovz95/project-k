// Per-view scores + walk-forward checks for the Performance group calls (docs/perf-group-calls-plan.md).
// Pure — runs in workers/perfGroupValidate.worker.ts and in the golden tests.
//
// Inputs are each scope name's EXCESS bars (name ÷ the equal-weight rest of the scope,
// lib/excessBars), so every score is already relative: a market-wide month is never a call.
import { barsPricingOn } from "@shared/seasonalCourse";
import { barsFor, BARS_PER_YEAR, type BarMode } from "@shared/barMode";

// ── Daily / Weekly / Monthly bars (shared/barMode) ──
// Callers pass weekly / monthly EXCESS bars plus `bar`; window / lookback arguments arrive
// already in bars. Constants here scale: a year of bars, the six-month placebo shift, event
// date tolerance, annualising.
const perYear = (bar?: BarMode) => BARS_PER_YEAR[bar ?? "daily"];
const inBars = (dailyBars: number, bar?: BarMode) => (bar && bar !== "daily" ? barsFor(dailyBars, bar) : dailyBars);
/** Calendar days one bar spans (event look-ups, day-based placebo shifts). */
const barDays = (bar?: BarMode) => (bar === "monthly" ? 31 : bar === "weekly" ? 7 : 1);
import { groupScoreCalls, type GSMeta, type GSStatus } from "./groupScoreCalls";
import { buildReturnTable, forecastAt, calendarPlacebo, yearAxis, doyIndex, srChange, type SRChange } from "@shared/seasonalRank";
import { isoAddDays } from "@shared/seasonalScan";
import { widenRangeBear, widenRangeBull, fitBullWiden, type GroupRange } from "./seasonalGroupRange";
import { fitBearWiden } from "./bullBearMultiple";

// ── Ranges (bear / mid / bull of the group's outcome from its own past instances) ──
//
// Every view's outcome (a month's excess, an excess over the next horizon, a reaction…) has
// a history of past instances for each group. Bear / mid / bull = their 20th / median / 80th
// percentile. Calibrated in each walk-forward on EVERY group at every check (the range doesn't
// depend on the call), with optional bear / bull widening in log space, and fitted factors.
export interface RangeStat { n: number; below: number; inside: number; above: number }
export interface RangeCalib { raw: RangeStat; widened: RangeStat; kBear: number; kBull: number; fittedBear: number | null; fittedBull: number | null }
export function rangeFromValues(vals: number[], minN = 5): GroupRange | null {
  const v = vals.filter((x) => Number.isFinite(x)).sort((a, b) => a - b);
  if (v.length < minN) return null;
  const q = (p: number) => { const pos = (v.length - 1) * p, lo = Math.floor(pos), hi = Math.ceil(pos); return v[lo] + (v[hi] - v[lo]) * (pos - lo); };
  return { bear: q(0.2), mid: q(0.5), bull: q(0.8), n: v.length };
}
class RangeAcc {
  raw: RangeStat = { n: 0, below: 0, inside: 0, above: 0 };
  wid: RangeStat = { n: 0, below: 0, inside: 0, above: 0 };
  bp: [number, number][] = []; up: [number, number][] = [];
  /** `level`: outcomes are a metric's level changes — linear widening, no fitted k (the fit is log-space). */
  constructor(public kBear: number, public kBull: number, public level = false) {}
  private t(st: RangeStat, v: number, lo: number, hi: number) { st.n++; if (v < lo) st.below++; else if (v > hi) st.above++; else st.inside++; }
  add(real: number | null, rg: GroupRange | null) {
    if (real === null || !Number.isFinite(real) || !rg) return;
    this.t(this.raw, real, rg.bear, rg.bull);
    this.t(this.wid, real, widenRangeBear(rg.bear, this.kBear, this.level), widenRangeBull(rg.bull, this.kBull, this.level));
    if (this.level) return;
    this.bp.push([1 + real / 100, 1 + rg.bear / 100]); this.up.push([1 + real / 100, 1 + rg.bull / 100]);
  }
  result(): RangeCalib { return { raw: this.raw, widened: this.wid, kBear: this.kBear, kBull: this.kBull, fittedBear: fitBearWiden(this.bp, 0.2), fittedBull: fitBullWiden(this.up, 0.2) }; }
}
/** Groups (≥ 3 members) at every level with contrast; duplicates across levels kept once. */
function rangeGroups(names: string[], metas: GSMeta[], levels: string[]): string[][] {
  const by = new Map(metas.map((m) => [m.ticker, m]));
  const out = new Map<string, string[]>();
  for (const lv of levels) {
    const g = new Map<string, string[]>();
    for (const t of names) { const v = by.get(t)?.[lv]; if (v) g.set(v, [...(g.get(v) ?? []), t]); }
    if (g.size < 2) continue;
    for (const mem of g.values()) if (mem.length >= 3) out.set(mem.slice().sort().join("|"), mem);
  }
  return [...out.values()];
}
const meanOf = (xs: (number | null)[], need: number) => { const v = xs.filter((x): x is number => x !== null && Number.isFinite(x)); return v.length >= need ? v.reduce((a, b) => a + b, 0) / v.length : null; };

export type Bars = { date: string; close: number }[];

const MM = (m: number) => String(m).padStart(2, "0");
/** Last calendar day of month m (1–12) of year y; m = 0 → 31 Dec of y − 1. */
const lastDayOf = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
/** % return of one name over calendar month m (1–12) of year y.
 *  Daily: first bar on / after the 1st → first bar on / after the next 1st.
 *  Weekly / monthly (priced "bar on or before"): the prior month's last day → this month's last
 *  day, i.e. the prior month's last bar → this month's last bar, as the Monthly table does
 *  (perfMonthStats). Anchoring on the 1sts instead took a bar stamped ON the 1st (a week ending on
 *  the 1st; the forming monthly bar on a month's first trading day) as the previous month's end:
 *  on weekly bars that mispriced ~28% of months (scripts/test-bar-mode.ts). */
function monthReturn(rf: (s: string, e: string) => number | null, y: number, m: number, bar?: BarMode): number | null {
  if (bar && bar !== "daily") return rf(lastDayOf(y, m - 1), lastDayOf(y, m));
  const s = `${y}-${MM(m)}-01`, e = m === 12 ? `${y + 1}-01-01` : `${y}-${MM(m + 1)}-01`;
  return rf(s, e);
}

/** Month-of-year table per name: rets[year][month-1] (NaN when unpriced).
 *  `change` (docs/metric-expansion-plan.md M2): a level-change metric's bars price as
 *  (b − a) × scale; omitted = % (price, unchanged). */
export interface MonthTable { years: number[]; rets: Map<number, number[]> }
export function monthTable(bars: Bars, change?: SRChange, bar?: BarMode): MonthTable {
  const { years, returnFor } = barsPricingOn(bars, change, bar);
  const rets = new Map<number, number[]>();
  for (const y of years) rets.set(y, Array.from({ length: 12 }, (_, i) => { const r = monthReturn(returnFor, y, i + 1, bar); return r == null || !Number.isFinite(r) ? NaN : r; }));
  return { years, rets };
}

/** A name's average excess return in month m over `years` (needs ≥ minYears priced years). */
export function monthScore(t: MonthTable, m: number, years: number[], minYears: number): number {
  const xs = years.map((y) => t.rets.get(y)?.[m - 1]).filter((x): x is number => x !== undefined && Number.isFinite(x));
  return xs.length >= minYears ? xs.reduce((a, b) => a + b, 0) / xs.length : NaN;
}

/** Scores for the panel: month m over every complete year before the current one. */
export function monthlyScores(barsBy: Record<string, Bars>, m: number, minYears = 5, asOfYear = new Date().getFullYear(), change?: SRChange, bar?: BarMode): Map<string, number> {
  const out = new Map<string, number>();
  for (const [t, b] of Object.entries(barsBy)) {
    const tb = monthTable(b, change, bar);
    const v = monthScore(tb, m, tb.years.filter((y) => y < asOfYear || (y === asOfYear && m < new Date().getMonth() + 1)), minYears);
    if (Number.isFinite(v)) out.set(t, v);
  }
  return out;
}

// ── Walk-forward (generic result shape for every view) ───────────────────────

export interface PGOutcome { n: number; hit: number; mean: number; t: number | null }
export interface PGValidateResult {
  /** Range calibration (every group, every check) + fitted widening. */
  range?: RangeCalib;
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

export interface MonthlyValidateInput { bars: Record<string, Bars>; metas: GSMeta[]; scope: string[]; levels: string[]; minYears?: number; permutations?: number; kBear?: number; kBull?: number; bar?: BarMode;
  /** Level-change metric (docs/metric-expansion-plan.md M2): scores, outcomes and ranges use it. Omitted = % (price). */
  change?: SRChange }

/**
 * Monthly: for each month m of each year Y, score every name on month m over years < Y only,
 * make the calls, and score each on the group's mean excess return in month m of year Y
 * (signed by direction). Placebos: (1) the same calls made with the scores of month m+6
 * ("wrong month" — month-of-year effects should beat it); (2) a random same-size group.
 */
export function validateMonthly(p: MonthlyValidateInput, onProgress?: (d: number, t: number) => void): PGValidateResult {
  const minYears = p.minYears ?? 5;
  const names = p.scope.filter((t) => p.bars[t]?.length);
  const tables = new Map(names.map((t) => [t, monthTable(p.bars[t], p.change, p.bar)]));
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
  const racc = new RangeAcc(p.kBear ?? 1, p.kBull ?? 1, p.change?.mode === "level");
  const rgroups = rangeGroups(names, p.metas, p.levels);
  for (const [Y, m] of checks) {
    const key = `${Y}-${MM(m)}`;
    for (const mem of rgroups) racc.add(groupOutcome(mem, Y, m), rangeFromValues(allYears.filter((y) => y < Y).map((y) => groupOutcome(mem, y, m) ?? NaN)));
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
    view: "monthly", checks: checks.length, range: racc.result(),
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

export interface SRScoreOpts { horizonDays: number; minYears: number; lookback: number; shrinkK: number; bar?: BarMode }

/** Every name's point-in-time seasonal score (shrunk t of its EXCESS return over the next
 *  horizon, prior years only — shared/seasonalRank forecastAt) as of `iso`. */
export function seasonalRankScores(barsBy: Record<string, Bars>, iso: string, o: SRScoreOpts & { change?: SRChange }): Map<string, number> {
  const list = Object.entries(barsBy);
  const axis = yearAxis(list.map(([, b]) => b));
  const out = new Map<string, number>();
  for (const [t, b] of list) {
    const st = forecastAt(buildReturnTable(b, o.horizonDays, axis, o.change, o.bar ?? "daily"), iso, o);
    if (st.score != null && Number.isFinite(st.score)) out.set(t, st.score);
  }
  return out;
}

export interface SRValidateInput extends SRScoreOpts { bars: Record<string, Bars>; metas: GSMeta[]; scope: string[]; levels: string[]; permutations?: number; kBear?: number; kBull?: number;
  /** Level-change metric (docs/metric-expansion-plan.md §3.5): scores, placebo and outcomes all use it. Omitted = % (price). */
  change?: SRChange }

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
  const tables = new Map(names.map((t) => [t, buildReturnTable(p.bars[t], p.horizonDays, axis, p.change, p.bar ?? "daily")]));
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
  const racc = new RangeAcc(p.kBear ?? 1, p.kBull ?? 1, p.change?.mode === "level");
  const rgroups = rangeGroups(names, p.metas, p.levels);
  const priorAt = (members: string[], iso: string) => {
    const vals: number[] = [];
    for (let y = axis.firstYear; y < +iso.slice(0, 4); y++) { const v = groupOutcome(members, `${y}${iso.slice(4)}`.replace(/-02-29$/, "-02-28")); if (v !== null) vals.push(v); }
    return vals;
  };
  for (const iso of checks) {
    for (const mem of rgroups) racc.add(groupOutcome(mem, iso), rangeFromValues(priorAt(mem, iso)));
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
    view: "seasonal-rank", checks: checks.length, range: racc.result(), first: checks[0] ?? "", last: checks[checks.length - 1] ?? "",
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
/** % change of bars from index i0 to i1 (null when out of range / unpriced); a level-change
 *  metric: (b − a) × scale (shared/seasonalRank srChange). */
function chg(b: Bars, i0: number, i1: number, change?: SRChange): number | null {
  if (i0 < 0 || i1 >= b.length || i1 <= i0) return null;
  const a = b[i0].close, c = b[i1].close;
  if (change?.mode === "level") return srChange(a, c, change);
  return a > 0 && c > 0 ? (c / a - 1) * 100 : null;
}

/** Trailing excess return over `bars` trading days as of the last bar (or `iso`). */
export function momentumScores(barsBy: Record<string, Bars>, lookbackBars: number, iso?: string, change?: SRChange): Map<string, number> {
  const out = new Map<string, number>();
  for (const [t, b] of Object.entries(barsBy)) {
    const i = iso ? idxAtOrBefore(b, iso) : b.length - 1;
    const r = chg(b, i - lookbackBars, i, change);
    if (r !== null && Number.isFinite(r)) out.set(t, r);
  }
  return out;
}

export interface MomentumValidateInput { bars: Record<string, Bars>; metas: GSMeta[]; scope: string[]; levels: string[]; lookbackBars: number; permutations?: number; kBear?: number; kBull?: number; change?: SRChange; bar?: BarMode }

/**
 * Momentum: at every month-end, score each name on its trailing excess return over the lookback,
 * make the calls, and score each on the group's mean excess return over the NEXT lookback
 * (does leadership persist?). Placebos: (1) the same call scored six months later (126 bars on —
 * is the group just always ahead?); (2) a random same-size group.
 */
export function validateMomentum(p: MomentumValidateInput, onProgress?: (d: number, t: number) => void): PGValidateResult {
  const names = p.scope.filter((t) => p.bars[t]?.length);
  const L = p.lookbackBars, SHIFT = inBars(126, p.bar), YEAR = perYear(p.bar);
  const metaBy = new Map(p.metas.map((m) => [m.ticker, m]));
  let seed = 31337; const rand = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
  // Month-end check dates on the longest name's calendar, with room for the forward window.
  const ref = names.reduce((best, t) => (p.bars[t].length > (p.bars[best]?.length ?? 0) ? t : best), names[0]);
  const cal = ref ? p.bars[ref].map((x) => x.date) : [];
  // Non-overlapping: checks one forward window (L bars) apart — overlapping forward windows
  // share outcomes and inflate t (pure noise gave t 3.0 with monthly checks at L = 63).
  const checks: string[] = [];
  for (let i = L + YEAR; i + L < cal.length; i += L) checks.push(cal[i]);
  const fwd = (t: string, iso: string, shift: number) => { const b = p.bars[t]; const i = idxAtOrBefore(b, iso); return i < 0 ? null : chg(b, i + shift, i + shift + L, p.change); };
  const groupFwd = (members: string[], iso: string, shift: number) => {
    const xs = members.map((t) => fwd(t, iso, shift)).filter((x): x is number => x !== null && Number.isFinite(x));
    return xs.length >= Math.max(2, Math.ceil(members.length / 2)) ? xs.reduce((a, b) => a + b, 0) / xs.length : null;
  };
  const buckets = { call: { real: new Map<string, number[]>(), p1: new Map<string, number[]>(), p2: new Map<string, number[]>() }, lean: { real: new Map<string, number[]>(), p1: new Map<string, number[]>(), p2: new Map<string, number[]>() } };
  const push = (mp: Map<string, number[]>, k: string, v: number) => { const a = mp.get(k) ?? []; a.push(v); mp.set(k, a); };
  const examples: PGValidateResult["examples"] = [];
  let done = 0;
  const racc = new RangeAcc(p.kBear ?? 1, p.kBull ?? 1, p.change?.mode === "level");
  const rgroups = rangeGroups(names, p.metas, p.levels);
  // Past non-overlapping L-bar windows that ended by the check (on the reference calendar).
  const pastWindows = (members: string[], iso: string) => {
    const i = idxAtOrBefore(p.bars[ref], iso);
    const vals: number[] = [];
    for (let e = i; e - L >= 0 && vals.length < 60; e -= L) {
      const sD = cal[e - L], eD = cal[e];
      const v = meanOf(members.map((t) => { const b = p.bars[t]; return chg(b, idxAtOrBefore(b, sD), idxAtOrBefore(b, eD), p.change); }), Math.max(2, Math.ceil(members.length / 2)));
      if (v !== null) vals.push(v);
    }
    return vals;
  };
  for (const iso of checks) {
    for (const mem of rgroups) racc.add(groupFwd(mem, iso, 0), rangeFromValues(pastWindows(mem, iso)));
    const sub: Record<string, Bars> = {};
    for (const t of names) sub[t] = p.bars[t];
    const rows = groupScoreCalls(momentumScores(sub, L, iso, p.change), p.metas, names, { levels: p.levels, permutations: p.permutations ?? 300 }).rows.filter((r) => r.status === "call" || r.status === "lean");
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
    view: "momentum", checks: checks.length, range: racc.result(), first: checks[0] ?? "", last: checks[checks.length - 1] ?? "",
    placebos: ["Same call, six months later", "Random group, same dates"],
    // checks are one lookback apart (non-overlapping outcomes)
    byStatus: {
      call: { real: outcomeStat(buckets.call.real), p1: outcomeStat(buckets.call.p1), p2: outcomeStat(buckets.call.p2) },
      lean: { real: outcomeStat(buckets.lean.real), p1: outcomeStat(buckets.lean.p1), p2: outcomeStat(buckets.lean.p2) },
    },
    examples: examples.slice(-12),
  };
}

// ── P4: Event Returns ────────────────────────────────────────────────────────

/** First bar index with date ≥ iso, within 5 calendar days (−1 otherwise). */
function idxOnOrAfter(b: Bars, iso: string, tolDays = 5): number {
  let lo = 0, hi = b.length;
  while (lo < hi) { const m = (lo + hi) >> 1; if (b[m].date < iso) lo = m + 1; else hi = m; }
  return lo < b.length && b[lo].date <= isoAddDays(iso, tolDays) ? lo : -1;
}
/** Excess % reaction from the event-day close to `w` bars later (the view's post-event convention). */
export function eventReaction(b: Bars, iso: string, w: number, change?: SRChange, bar?: BarMode): number | null {
  // Weekly / monthly bars: the event lands on the bar that contains it.
  const i = idxOnOrAfter(b, iso, bar && bar !== "daily" ? barDays(bar) : 5);
  return i < 0 ? null : chg(b, i, i + w, change);
}

/** Average excess reaction per name over its events before `before` (all when omitted); ≥ minEvents. */
export function eventScores(barsBy: Record<string, Bars>, eventsBy: Record<string, string[]>, w: number, minEvents = 4, before?: string, change?: SRChange, bar?: BarMode): Map<string, number> {
  const out = new Map<string, number>();
  for (const [t, b] of Object.entries(barsBy)) {
    const xs: number[] = [];
    for (const e of eventsBy[t] ?? []) {
      if (before && e >= before) continue;
      const r = eventReaction(b, e, w, change, bar);
      if (r !== null && Number.isFinite(r)) xs.push(r);
    }
    if (xs.length >= minEvents) out.set(t, xs.reduce((a, c) => a + c, 0) / xs.length);
  }
  return out;
}

export interface EventValidateInput { bars: Record<string, Bars>; eventsBy: Record<string, string[]>; macro: boolean; windowBars: number; minEvents?: number; metas: GSMeta[]; scope: string[]; levels: string[]; permutations?: number; kBear?: number; kBull?: number; change?: SRChange; bar?: BarMode }

/**
 * Event Returns: macro events — each event date is a check; company events — each calendar
 * quarter is a check and each member's outcome is its first event inside the quarter. Scores use
 * only events before the check; outcome = the group's mean excess reaction (signed). Placebos:
 * (1) the same call scored on a non-event date (15 calendar days after each event);
 * (2) a random same-size group.
 */
export function validateEvents(p: EventValidateInput, onProgress?: (d: number, t: number) => void): PGValidateResult {
  const names = p.scope.filter((t) => p.bars[t]?.length);
  const minEvents = p.minEvents ?? 4;
  const metaBy = new Map(p.metas.map((m) => [m.ticker, m]));
  // Calendar room for the forward window, and the non-event placebo shift (≥ one bar on).
  const winDays = Math.ceil(p.windowBars * 1.5 * (p.bar === "monthly" ? 30.4 : p.bar === "weekly" ? 7 : 1)) + 20;
  const placeboDays = p.bar === "monthly" ? 45 : 15;
  let seed = 2718; const rand = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
  const lastDate = names.reduce((m, t) => { const b = p.bars[t]; const d = b[b.length - 1].date; return d > m ? d : m; }, "");
  // Check points and, per check, each name's outcome event date.
  // Only dates inside the price history (the workbook carries junk like Excel's 1899-12-30 zero date).
  const firstDate = names.reduce((m, t) => { const d = p.bars[t][0].date; return !m || d < m ? d : m; }, "");
  const all = [...new Set(names.flatMap((t) => p.eventsBy[t] ?? []))].filter((d) => d >= firstDate && d <= lastDate).sort();
  const checks: { at: string; eventOf: (t: string) => string | null }[] = [];
  if (p.macro) {
    for (const e of all) if (isoAddDays(e, winDays) < lastDate) checks.push({ at: e, eventOf: (t) => ((p.eventsBy[t] ?? []).includes(e) ? e : null) });
  } else if (all.length) {
    const y0 = +all[0].slice(0, 4), y1 = +lastDate.slice(0, 4);
    for (let y = y0; y <= y1; y++) for (let q = 0; q < 4; q++) {
      const s = `${y}-${MM(q * 3 + 1)}-01`, e = q === 3 ? `${y + 1}-01-01` : `${y}-${MM(q * 3 + 4)}-01`;
      if (isoAddDays(e, winDays) >= lastDate) continue;
      checks.push({ at: s, eventOf: (t) => (p.eventsBy[t] ?? []).find((d) => d >= s && d < e) ?? null });
    }
  }
  const groupOut = (members: string[], eventOf: (t: string) => string | null, shiftDays: number) => {
    const xs: number[] = [];
    for (const t of members) { const e = eventOf(t); if (!e) continue; const r = eventReaction(p.bars[t], shiftDays ? isoAddDays(e, shiftDays) : e, p.windowBars, p.change, p.bar); if (r !== null && Number.isFinite(r)) xs.push(r); }
    return xs.length >= Math.max(2, Math.ceil(members.length / 2)) ? xs.reduce((a, b) => a + b, 0) / xs.length : null;
  };
  const buckets = { call: { real: new Map<string, number[]>(), p1: new Map<string, number[]>(), p2: new Map<string, number[]>() }, lean: { real: new Map<string, number[]>(), p1: new Map<string, number[]>(), p2: new Map<string, number[]>() } };
  const push = (mp: Map<string, number[]>, k: string, v: number) => { const a = mp.get(k) ?? []; a.push(v); mp.set(k, a); };
  const examples: PGValidateResult["examples"] = [];
  let done = 0, used = 0;
  const usedAt: string[] = [];
  const racc = new RangeAcc(p.kBear ?? 1, p.kBull ?? 1, p.change?.mode === "level");
  const rgroups = rangeGroups(names, p.metas, p.levels);
  for (let ci = 0; ci < checks.length; ci++) {
    const c = checks[ci];
    // Range: the group's reaction at every EARLIER check (macro: earlier releases; company: earlier quarters).
    for (const mem of rgroups) racc.add(groupOut(mem, c.eventOf, 0), rangeFromValues(checks.slice(Math.max(0, ci - 60), ci).map((pc) => groupOut(mem, pc.eventOf, 0) ?? NaN)));
  }
  for (const c of checks) {
    const sub: Record<string, Bars> = {};
    for (const t of names) sub[t] = p.bars[t];
    const sc = eventScores(sub, p.eventsBy, p.windowBars, minEvents, c.at, p.change, p.bar);
    if (sc.size >= 6) {
      used++; usedAt.push(c.at);
      const rows = groupScoreCalls(sc, p.metas, names, { levels: p.levels, permutations: p.permutations ?? 300 }).rows.filter((r) => r.status === "call" || r.status === "lean");
      for (const r of rows) {
        const members = names.filter((t) => metaBy.get(t)?.[r.level] === r.group);
        const sign = r.direction === "out" ? 1 : -1;
        const o = groupOut(members, c.eventOf, 0);
        if (o === null) continue;
        const b = buckets[r.status as "call" | "lean"];
        push(b.real, c.at, sign * o);
        const pl = groupOut(members, c.eventOf, placeboDays);
        if (pl !== null) push(b.p1, c.at, sign * pl);
        const pool = names.slice();
        for (let i = pool.length - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); [pool[i], pool[j]] = [pool[j], pool[i]]; }
        const rg = groupOut(pool.slice(0, members.length), c.eventOf, 0);
        if (rg !== null) push(b.p2, c.at, sign * rg);
        if (r.status === "call") examples.push({ date: c.at, level: r.level, group: r.group, direction: r.direction, outcome: sign * o });
      }
    }
    onProgress?.(++done, checks.length);
  }
  return {
    view: "events", checks: used, range: racc.result(), first: usedAt[0] ?? "", last: usedAt[usedAt.length - 1] ?? "",
    placebos: ["Same call on a non-event date (+15 days)", "Random group, same events"],
    byStatus: {
      call: { real: outcomeStat(buckets.call.real), p1: outcomeStat(buckets.call.p1), p2: outcomeStat(buckets.call.p2) },
      lean: { real: outcomeStat(buckets.lean.real), p1: outcomeStat(buckets.lean.p1), p2: outcomeStat(buckets.lean.p2) },
    },
    examples: examples.slice(-12),
  };
}

// ── P5: Regimes ──────────────────────────────────────────────────────────────

/** The regime timeline as passed to the worker: state per calendar day from `start` (−1 = no reading). */
export interface RegimeTL { start: string; state: ArrayLike<number>; names: string[]; valid: number[] }
const dayMs = (iso: string) => Date.parse(iso + "T00:00:00Z");
export function stateAt(tl: RegimeTL, iso: string): number {
  const i = Math.round((dayMs(iso) - dayMs(tl.start)) / 86400000);
  return i >= 0 && i < tl.state.length ? tl.state[i] : -1;
}

/** Annualised mean daily EXCESS return (%) on days whose state (known at the prior close) is
 *  `state`, using days before `before` only; null with fewer than `minDays` such days. */
/** One day's change as the regime engine counts it: price c / a − 1; a level-change metric
 *  (c − a) × scale / 100 (so × 100 later reads in the metric's unit, as shared/macroRegimes). */
function dayChange(a: number, c: number, change?: SRChange): number | null {
  if (change?.mode === "level") return Number.isFinite(a) && Number.isFinite(c) ? ((c - a) * change.scale) / 100 : null;
  return a > 0 && c > 0 ? c / a - 1 : null;
}
function stateMean(b: Bars, tl: RegimeTL, state: number, before: string | undefined, minDays: number, change?: SRChange, bar?: BarMode): number | null {
  let s = 0, n = 0;
  for (let i = 1; i < b.length; i++) {
    if (before && b[i].date >= before) break;
    if (stateAt(tl, b[i - 1].date) !== state) continue;
    const r = dayChange(b[i - 1].close, b[i].close, change);
    if (r !== null) { s += r; n++; }
  }
  return n >= minDays ? (s / n) * perYear(bar) * 100 : null;
}

export function regimeScores(barsBy: Record<string, Bars>, tl: RegimeTL, state: number, before?: string, minDays = 126, change?: SRChange, bar?: BarMode): Map<string, number> {
  const out = new Map<string, number>();
  if (state < 0) return out;
  for (const [t, b] of Object.entries(barsBy)) { const v = stateMean(b, tl, state, before, minDays, change, bar); if (v !== null && Number.isFinite(v)) out.set(t, v); }
  return out;
}

export interface RegimeValidateInput { bars: Record<string, Bars>; tl: RegimeTL; metas: GSMeta[]; scope: string[]; levels: string[]; horizonBars?: number; minDays?: number; permutations?: number; kBear?: number; kBull?: number; change?: SRChange; bar?: BarMode }

/**
 * Regimes: every `horizonBars` (non-overlapping), read the state known that day, score each name
 * on its excess return in that state over EARLIER days only, make the calls, and score each on the
 * group's excess return over the next `horizonBars`. Placebos: (1) the same procedure with the
 * scores of a DIFFERENT state (is it the regime, or just the group?); (2) a random same-size group.
 */
export function validateRegimes(p: RegimeValidateInput, onProgress?: (d: number, t: number) => void): PGValidateResult {
  const H = p.horizonBars ?? inBars(21, p.bar), minDays = p.minDays ?? inBars(126, p.bar), YEAR = perYear(p.bar);
  const names = p.scope.filter((t) => p.bars[t]?.length);
  const metaBy = new Map(p.metas.map((m) => [m.ticker, m]));
  let seed = 1618; const rand = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
  const ref = names.reduce((best, t) => (p.bars[t].length > (p.bars[best]?.length ?? 0) ? t : best), names[0]);
  const cal = ref ? p.bars[ref].map((x) => x.date) : [];
  const checks: string[] = [];
  for (let i = 3 * YEAR; i + H < cal.length; i += H) checks.push(cal[i]);
  const fwd = (t: string, iso: string) => { const b = p.bars[t]; const i = idxAtOrBefore(b, iso); return i < 0 ? null : chg(b, i, i + H, p.change); };
  const groupFwd = (members: string[], iso: string) => {
    const xs = members.map((t) => fwd(t, iso)).filter((x): x is number => x !== null && Number.isFinite(x));
    return xs.length >= Math.max(2, Math.ceil(members.length / 2)) ? xs.reduce((a, b) => a + b, 0) / xs.length : null;
  };
  const buckets = { call: { real: new Map<string, number[]>(), p1: new Map<string, number[]>(), p2: new Map<string, number[]>() }, lean: { real: new Map<string, number[]>(), p1: new Map<string, number[]>(), p2: new Map<string, number[]>() } };
  const push = (mp: Map<string, number[]>, k: string, v: number) => { const a = mp.get(k) ?? []; a.push(v); mp.set(k, a); };
  const examples: PGValidateResult["examples"] = [];
  const usedAt: string[] = [];
  // Per name and state: running sums of daily excess returns / day counts (O(1) per check).
  const nS = Math.max(...p.tl.valid, 0) + 1;
  const pre = new Map(names.map((t) => {
    const b = p.bars[t];
    const sum = Array.from({ length: nS }, () => new Float64Array(b.length + 1));
    const cnt = Array.from({ length: nS }, () => new Int32Array(b.length + 1));
    for (let i = 1; i <= b.length; i++) {
      for (let k = 0; k < nS; k++) { sum[k][i] = sum[k][i - 1]; cnt[k][i] = cnt[k][i - 1]; }
      if (i >= 2) {
        const st = stateAt(p.tl, b[i - 2].date), r = dayChange(b[i - 2].close, b[i - 1].close, p.change);
        if (st >= 0 && st < nS && r !== null) { sum[st][i] += r; cnt[st][i]++; }
      }
    }
    return [t, { sum, cnt }];
  }));
  const scoresBefore = (state: number, iso: string) => {
    const out = new Map<string, number>();
    for (const t of names) {
      const b = p.bars[t], pr = pre.get(t)!;
      let lo = 0, hi = b.length; while (lo < hi) { const m = (lo + hi) >> 1; if (b[m].date < iso) lo = m + 1; else hi = m; }
      const n = pr.cnt[state]?.[lo] ?? 0;
      if (n >= minDays) out.set(t, (pr.sum[state][lo] / n) * YEAR * 100);
    }
    return out;
  };
  let done = 0;
  const racc = new RangeAcc(p.kBear ?? 1, p.kBull ?? 1, p.change?.mode === "level");
  const rgroups = rangeGroups(names, p.metas, p.levels);
  // Range: next-H returns from earlier H-spaced dates in the same state whose window ended by the check.
  const sameStatePast = (members: string[], iso: string, st: number) => {
    const i = idxAtOrBefore(p.bars[ref], iso);
    const vals: number[] = [];
    for (let k = i - H; k >= 0 && vals.length < 80; k -= H) if (stateAt(p.tl, cal[k]) === st) { const v = groupFwd(members, cal[k]); if (v !== null) vals.push(v); }
    return vals;
  };
  for (const iso of checks) {
    const st = stateAt(p.tl, iso);
    if (st >= 0) for (const mem of rgroups) racc.add(groupFwd(mem, iso), rangeFromValues(sameStatePast(mem, iso, st)));
    const others = p.tl.valid.filter((v) => v !== st);
    if (st < 0 || !others.length) { onProgress?.(++done, checks.length); continue; }
    const wrong = others[Math.floor(rand() * others.length)];
    const sub: Record<string, Bars> = {};
    for (const t of names) sub[t] = p.bars[t];
    let any = false;
    for (const [state, which] of [[st, "real"], [wrong, "p1"]] as const) {
      const sc = scoresBefore(state, iso);
      if (sc.size < 6) continue;
      any = true;
      const rows = groupScoreCalls(sc, p.metas, names, { levels: p.levels, permutations: p.permutations ?? 300 }).rows.filter((r) => r.status === "call" || r.status === "lean");
      for (const r of rows) {
        const members = names.filter((t) => metaBy.get(t)?.[r.level] === r.group);
        const sign = r.direction === "out" ? 1 : -1;
        const o = groupFwd(members, iso);
        if (o === null) continue;
        const b = buckets[r.status as "call" | "lean"];
        push(b[which], iso, sign * o);
        if (which === "real") {
          const pool = names.slice();
          for (let i = pool.length - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); [pool[i], pool[j]] = [pool[j], pool[i]]; }
          const rg = groupFwd(pool.slice(0, members.length), iso);
          if (rg !== null) push(b.p2, iso, sign * rg);
          if (r.status === "call") examples.push({ date: iso, level: r.level, group: `${r.group} (${p.tl.names[st] ?? st})`, direction: r.direction, outcome: sign * o });
        }
      }
    }
    if (any) usedAt.push(iso);
    onProgress?.(++done, checks.length);
  }
  return {
    view: "regimes", checks: usedAt.length, range: racc.result(), first: usedAt[0] ?? "", last: usedAt[usedAt.length - 1] ?? "",
    placebos: ["Scores from a different regime state", "Random group, same dates"],
    byStatus: {
      call: { real: outcomeStat(buckets.call.real), p1: outcomeStat(buckets.call.p1), p2: outcomeStat(buckets.call.p2) },
      lean: { real: outcomeStat(buckets.lean.real), p1: outcomeStat(buckets.lean.p1), p2: outcomeStat(buckets.lean.p2) },
    },
    examples: examples.slice(-12),
  };
}


// ── Current ranges for the panels (same history rules, as of today) ─────────

const mtCache = new WeakMap<Bars, Map<string, MonthTable>>();
const mt = (b: Bars, change?: SRChange, bar?: BarMode) => {
  const key = `${change?.mode === "level" ? "l" : "p"}|${bar ?? "daily"}`;
  let m = mtCache.get(b); if (!m) { m = new Map(); mtCache.set(b, m); }
  let t = m.get(key); if (!t) { t = monthTable(b, change, bar); m.set(key, t); } return t;
};
/** Monthly: the group's excess in month m over every complete prior year. */
export function monthlyGroupRange(bars: Record<string, Bars>, members: string[], m: number, change?: SRChange, bar?: BarMode): GroupRange | null {
  const now = new Date(), Y = now.getFullYear(), curM = now.getMonth() + 1;
  const years = new Set<number>();
  for (const t of members) if (bars[t]) for (const y of mt(bars[t], change, bar).years) if (y < Y || (y === Y && m < curM)) years.add(y);
  const vals = [...years].map((y) => meanOf(members.map((t) => { const v = bars[t] ? mt(bars[t], change, bar).rets.get(y)?.[m - 1] : undefined; return v === undefined || !Number.isFinite(v) ? null : v; }), Math.max(2, Math.ceil(members.length / 2))) ?? NaN);
  return rangeFromValues(vals);
}
/** Seasonal Rank: the group's excess over the next horizon from today's MM-DD in every prior year. */
export function seasonalRankGroupRange(bars: Record<string, Bars>, members: string[], iso: string, horizonDays: number, change?: SRChange, bar?: BarMode): GroupRange | null {
  const y0 = +iso.slice(0, 4);
  const vals: number[] = [];
  const coarse = !!bar && bar !== "daily";
  for (let y = y0 - 1; y >= y0 - 25; y--) {
    const s = `${y}${iso.slice(4)}`.replace(/-02-29$/, "-02-28"), e = isoAddDays(s, horizonDays);
    // Weekly / monthly bars: the bar on or before each end (as the Seasonal Rank table).
    const v = meanOf(members.map((t) => { const b = bars[t]; if (!b) return null; const i = coarse ? idxAtOrBefore(b, s) : idxOnOrAfter(b, s), j = coarse ? (e <= b[b.length - 1].date ? idxAtOrBefore(b, e) : -1) : idxOnOrAfter(b, e); return i < 0 || j < 0 ? null : change?.mode === "level" ? (j > i ? srChange(b[i].close, b[j].close, change) : null) : chg(b, i, j); }), Math.max(2, Math.ceil(members.length / 2)));
    if (v !== null) vals.push(v);
  }
  return rangeFromValues(vals);
}
/** Momentum: the group's excess over past non-overlapping L-bar windows. */
export function momentumGroupRange(bars: Record<string, Bars>, members: string[], L: number, change?: SRChange): GroupRange | null {
  const ref = members.reduce((best, t) => ((bars[t]?.length ?? 0) > (bars[best]?.length ?? 0) ? t : best), members[0]);
  const cal = bars[ref]?.map((x) => x.date) ?? [];
  const vals: number[] = [];
  for (let e = cal.length - 1; e - L >= 0 && vals.length < 60; e -= L) {
    const v = meanOf(members.map((t) => { const b = bars[t]; if (!b) return null; return chg(b, idxAtOrBefore(b, cal[e - L]), idxAtOrBefore(b, cal[e]), change); }), Math.max(2, Math.ceil(members.length / 2)));
    if (v !== null) vals.push(v);
  }
  return rangeFromValues(vals);
}
/** Event Returns: the group's reaction at past events (macro: each release; company: each quarter's first event per member). */
export function eventGroupRange(bars: Record<string, Bars>, eventsBy: Record<string, string[]>, members: string[], w: number, macro: boolean, change?: SRChange, bar?: BarMode): GroupRange | null {
  const need = Math.max(2, Math.ceil(members.length / 2));
  const vals: number[] = [];
  if (macro) {
    const all = [...new Set(members.flatMap((t) => eventsBy[t] ?? []))].sort().slice(-80);
    for (const e of all) { const v = meanOf(members.map((t) => (bars[t] && (eventsBy[t] ?? []).includes(e) ? eventReaction(bars[t], e, w, change, bar) : null)), need); if (v !== null) vals.push(v); }
  } else {
    const byQ = new Map<string, (number | null)[]>();
    for (const t of members) for (const e of eventsBy[t] ?? []) { if (!bars[t]) continue; const q = `${e.slice(0, 4)}Q${Math.floor((+e.slice(5, 7) - 1) / 3)}`; const arr = byQ.get(q) ?? []; arr.push(eventReaction(bars[t], e, w, change, bar)); byQ.set(q, arr); }
    for (const arr of byQ.values()) { const v = meanOf(arr, need); if (v !== null) vals.push(v); }
  }
  return rangeFromValues(vals);
}
/** Regimes: the group's next-H excess from past H-spaced days in `state`. */
export function regimeGroupRange(bars: Record<string, Bars>, tl: RegimeTL, members: string[], state: number, H = 21, change?: SRChange): GroupRange | null {
  const ref = members.reduce((best, t) => ((bars[t]?.length ?? 0) > (bars[best]?.length ?? 0) ? t : best), members[0]);
  const cal = bars[ref]?.map((x) => x.date) ?? [];
  const vals: number[] = [];
  for (let k = cal.length - 1 - H; k >= 0 && vals.length < 80; k -= H) {
    if (stateAt(tl, cal[k]) !== state) continue;
    const v = meanOf(members.map((t) => { const b = bars[t]; if (!b) return null; const i = idxAtOrBefore(b, cal[k]); return i < 0 ? null : chg(b, i, i + H, change); }), Math.max(2, Math.ceil(members.length / 2)));
    if (v !== null) vals.push(v);
  }
  return rangeFromValues(vals);
}
