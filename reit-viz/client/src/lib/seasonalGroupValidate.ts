// Seasonal group calls — walk-forward validation (docs/seasonal-group-calls-plan.md G3).
// Runs in workers/seasonalGroupValidate.worker.ts.
//
// For each past year Y and each check date D (1st and 15th of every month; a call is scored only
// when its period does not overlap the last scored period of the same group / direction):
//   1. mine every scope name's vs-rest-of-scope windows from years ≤ Y−2 only (a window
//      that wraps year-end in Y−1 would otherwise read Y's data — one year is the price
//      of no lookahead), with the page's scan settings and visible-window rules;
//   2. place them relative to D (live / starting within the look-ahead), vote, roll up
//      and test exactly as the panel does (lib/seasonalGroupCalls);
//   3. score every call on what happened: the group's equal-weight mean EXCESS return
//      (each member ÷ the rest of scope) over the call's period, signed by its direction.
// Placebos: (a) the same call six months later (does the group just always win?), and
// (b) a random group of the same size over the same period (is the period just good for
// whoever?).
import { barsPricingOn } from "@shared/seasonalCourse";
import type { BarMode } from "@shared/barMode";
import { scanSeasonalWindows, isoAddDays, type SeasonalScanOpts } from "@shared/seasonalScan";
import { checkWindowRelevance, visibleSeasonalRows, type SeasonalPatternRow, type SeasonalView } from "./seasonalWindows";
import { groupCalls, type SGMeta, type SGWindowIn, type SGStatus } from "./seasonalGroupCalls";
import { groupPeriodRange, widenRangeBear, widenRangeBull, fitBullWiden } from "./seasonalGroupRange";
import { fitBearWiden } from "./bullBearMultiple";

export interface RangeStat { n: number; below: number; inside: number; above: number }

export interface SGValidateInput {
  /** name → its ÷ rest-of-scope bars (lib/excessBars). */
  bars: Record<string, { date: string; close: number }[]>;
  metas: SGMeta[];
  scope: string[];
  levels: string[];
  scan: SeasonalScanOpts;
  view: SeasonalView;
  lookahead: number;
  permutations?: number;
  /** Bear / bull widening applied to each range (1 = off). */
  bearWiden?: number;
  bullWiden?: number;
  /** A metric's change definition (docs/metric-expansion-plan.md §3.5): the bars are then
   *  metric excess series and every window / outcome uses it. Omitted = % change (price). */
  change?: { mode: "pct" | "level"; scale: number };
  /** Weekly / monthly excess bars (shared/barMode): spans price bar-on-or-before. Absent = daily. */
  bar?: BarMode;
}

export interface SGOutcomeStat { n: number; hit: number; mean: number; t: number | null }
export interface SGValidateResult {
  checks: number;
  firstYear: number;
  lastYear: number;
  byStatus: Record<"call" | "lean", { real: SGOutcomeStat; shifted: SGOutcomeStat; randomGroup: SGOutcomeStat }>;
  /** A few recent calls with their outcome (for the panel's drill-down). */
  examples: { date: string; level: string; group: string; direction: string; status: SGStatus; period: string; excess: number }[];
  /** Calibration of the bear / bull ranges (from earlier years' same span) of every listed group against
   *  the realised group excess (non-overlapping per group): raw, with the run's widening, and the fitted
   *  widening for 20% below. */
  range: { raw: RangeStat; widened: RangeStat; k: number; fitted: number | null; kBull: number; fittedBull: number | null };
}

function stat(xsByDate: Map<string, number[]>): SGOutcomeStat {
  const all = [...xsByDate.values()].flat();
  const n = all.length;
  if (!n) return { n: 0, hit: NaN, mean: NaN, t: null };
  const hit = all.filter((x) => x > 0).length / n;
  const mean = all.reduce((a, b) => a + b, 0) / n;
  // t over check dates (calls on one date share a market): per-date means.
  const per = [...xsByDate.values()].filter((v) => v.length).map((v) => v.reduce((a, b) => a + b, 0) / v.length);
  let t: number | null = null;
  if (per.length >= 5) {
    const m = per.reduce((a, b) => a + b, 0) / per.length;
    const sd = Math.sqrt(per.reduce((a, b) => a + (b - m) ** 2, 0) / (per.length - 1));
    t = sd > 0 ? m / (sd / Math.sqrt(per.length)) : null;
  }
  return { n, hit: hit * 100, mean, t };
}

export function runGroupValidation(p: SGValidateInput, onProgress?: (done: number, total: number) => void): SGValidateResult {
  const names = p.scope.filter((t) => p.bars[t]?.length);
  const lvl = p.change?.mode === "level";
  const pricing = new Map(names.map((t) => [t, barsPricingOn(p.bars[t], p.change, p.bar)]));
  const allYears = [...new Set(names.flatMap((t) => pricing.get(t)!.years))].sort((a, b) => a - b);
  const lastDate = names.reduce((m, t) => { const b = p.bars[t]; const d = b[b.length - 1].date; return d > m ? d : m; }, "");
  const lastYear = parseInt(lastDate.slice(0, 4));
  const firstYear = (allYears[0] ?? lastYear) + p.scan.minYears + 2;
  const metaBy = new Map(p.metas.map((m) => [m.ticker, m]));
  const rand = (() => { let a = 12345; return () => { a = (a * 1103515245 + 12345) & 0x7fffffff; return a / 0x7fffffff; }; })();

  // Excess return of one name between two ISO dates (first bars on / after each).
  const ret = (t: string, s: string, e: string): number | null => {
    const r = pricing.get(t)?.returnFor(s, e);
    return r == null || !Number.isFinite(r) ? null : r;
  };
  const groupMean = (members: string[], s: string, e: string): number | null => {
    const rs = members.map((m) => ret(m, s, e)).filter((x): x is number => x !== null);
    return rs.length >= Math.max(2, Math.ceil(members.length / 2)) ? rs.reduce((a, b) => a + b, 0) / rs.length : null;
  };

  const out = { call: { real: new Map<string, number[]>(), shifted: new Map<string, number[]>(), randomGroup: new Map<string, number[]>() }, lean: { real: new Map<string, number[]>(), shifted: new Map<string, number[]>(), randomGroup: new Map<string, number[]>() } };
  const examples: SGValidateResult["examples"] = [];
  const kW = p.bearWiden ?? 1, kB = p.bullWiden ?? 1;
  const bullPairs: [number, number][] = [];
  const rangeRaw: RangeStat = { n: 0, below: 0, inside: 0, above: 0 }, rangeW: RangeStat = { n: 0, below: 0, inside: 0, above: 0 };
  const rangePairs: [number, number][] = [];
  const rangeLastEnd = new Map<string, string>();
  const tallyR = (st: RangeStat, v: number, lo: number, hi: number) => { st.n++; if (v < lo) st.below++; else if (v > hi) st.above++; else st.inside++; };
  const checksAll: string[] = [];
  for (let y = firstYear; y <= lastYear; y++) for (let m = 1; m <= 12; m++) for (const d of [1, 15]) {
    const iso = `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
    if (isoAddDays(iso, p.scan.maxDays + p.lookahead) < lastDate) checksAll.push(iso); // outcome must be in
  }
  const mined = new Map<string, SeasonalPatternRow[]>(); // per year: rows mined from years ≤ Y−2
  // Non-overlapping outcomes: a call stays relevant across several half-month checks (windows run
  // up to maxDays + look-ahead), and re-scoring the same group over an overlapping period counts one
  // move many times and inflates t. Score a call only once its period starts after the last scored
  // period for the same level / group / direction / status has ended (placebos follow the call).
  const lastEnd = new Map<string, string>();
  let done = 0;
  for (const D of checksAll) {
    const Y = parseInt(D.slice(0, 4));
    let rows = mined.get(String(Y));
    if (!rows) {
      rows = [];
      for (const t of names) {
        const pr = pricing.get(t)!;
        const ys = pr.years.filter((yy) => yy <= Y - 2);
        if (ys.length < p.scan.minYears) continue;
        const { bullish, bearish } = scanSeasonalWindows(ys, pr.returnFor, p.scan);
        rows.push({ ticker: t, name: t, yearsOfData: ys.length, bullish: bullish as any, bearish: bearish as any });
      }
      rows = visibleSeasonalRows(rows, p.view);
      mined.set(String(Y), rows);
    }
    const today = new Date(`${D}T00:00:00`);
    const wins: SGWindowIn[] = [];
    for (const r of rows) for (const [side, list] of [["bull", r.bullish], ["bear", r.bearish]] as const) for (const w of list) {
      const rel = checkWindowRelevance(w as any, today, p.lookahead);
      if (!rel || rel.daysUntilEnd < 0) continue;
      wins.push({ subject: r.ticker, kind: "excess", legs: [r.ticker], bullish: side === "bull", tStat: w.tStat, daysUntilStart: rel.daysUntilStart, daysUntilEnd: rel.daysUntilEnd, label: `${w.startLabel} → ${w.endLabel}` });
    }
    if (wins.length) {
      const res = groupCalls(wins, p.metas, names, { levels: p.levels, permutations: p.permutations ?? 400 });
      // Range calibration on EVERY listed group (the range doesn't depend on the call; calls alone are
      // far too few), non-overlapping per level / group: realised group excess vs its point-in-time range.
      for (const c of res.rows) {
        if (!c.period || c.stream !== "ex") continue;
        const s = isoAddDays(D, Math.max(0, c.period.start)), e = isoAddDays(D, c.period.end);
        if (e <= s) continue;
        const rk = `${c.level}|${c.group}`;
        if ((rangeLastEnd.get(rk) ?? "") >= s) continue;
        const members = names.filter((t) => metaBy.get(t)?.[c.level] === c.group);
        const real = groupMean(members, s, e);
        const rg0 = real === null ? null : groupPeriodRange(p.bars, members, s, e, D, 0.2, 5, 20, p.change, p.bar);
        if (real === null || !rg0) continue;
        rangeLastEnd.set(rk, e);
        tallyR(rangeRaw, real, rg0.bear, rg0.bull);
        tallyR(rangeW, real, widenRangeBear(rg0.bear, kW, lvl), widenRangeBull(rg0.bull, kB, lvl));
        if (lvl) continue; // the fitted widening is log-space: price / % change only
        rangePairs.push([1 + real / 100, 1 + rg0.bear / 100]);
        bullPairs.push([1 + real / 100, 1 + rg0.bull / 100]);
      }
      for (const c of res.rows) {
        if ((c.status !== "call" && c.status !== "lean") || !c.period || c.stream !== "ex") continue;
        const s = isoAddDays(D, Math.max(0, c.period.start)), e = isoAddDays(D, c.period.end);
        if (e <= s) continue;
        const key = `${c.level}|${c.group}|${c.direction}|${c.status}`;
        if ((lastEnd.get(key) ?? "") >= s) continue;
        lastEnd.set(key, e);
        const members = names.filter((t) => metaBy.get(t)?.[c.level] === c.group);
        const sign = c.direction === "out" ? 1 : -1;
        const real = groupMean(members, s, e);
        if (real === null) continue;
        const bucket = out[c.status as "call" | "lean"];
        const push = (mp: Map<string, number[]>, v: number) => { const a = mp.get(D) ?? []; a.push(v); mp.set(D, a); };
        push(bucket.real, sign * real);

        const sh = groupMean(members, isoAddDays(s, 182), isoAddDays(e, 182));
        if (sh !== null && isoAddDays(e, 182) <= lastDate) push(bucket.shifted, sign * sh);
        const pool = names.slice();
        for (let i = pool.length - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); [pool[i], pool[j]] = [pool[j], pool[i]]; }
        const rg = groupMean(pool.slice(0, members.length), s, e);
        if (rg !== null) push(bucket.randomGroup, sign * rg);
        if (c.status === "call") examples.push({ date: D, level: c.level, group: c.group, direction: c.direction, status: c.status, period: `${s} → ${e}`, excess: sign * real });
      }
    }
    onProgress?.(++done, checksAll.length);
  }
  return {
    checks: checksAll.length, firstYear, lastYear,
    byStatus: {
      call: { real: stat(out.call.real), shifted: stat(out.call.shifted), randomGroup: stat(out.call.randomGroup) },
      lean: { real: stat(out.lean.real), shifted: stat(out.lean.shifted), randomGroup: stat(out.lean.randomGroup) },
    },
    examples: examples.slice(-12),
    range: { raw: rangeRaw, widened: rangeW, k: kW, fitted: fitBearWiden(rangePairs, 0.2), kBull: kB, fittedBull: fitBullWiden(bullPairs, 0.2) },
  };
}
