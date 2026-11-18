// Seasonal group calls — a bear / mid / bull range for a group's excess return over a call's
// period (docs/seasonal-group-calls-plan.md, "Ranges + bear widening"). Pure.
//
// The same calendar span in past years (start / end shifted back whole years), each year's value =
// the group's equal-weight mean EXCESS return over the span (members ÷ the equal-weight rest of
// scope, lib/excessBars). Bear / mid / bull = the q_lo / median / q_hi of those years.
// Widening (as in Bull / Bear): bear' = (1 + bear)^k − 1 in log space, only when bear < 0.
import { barsPricingOn } from "@shared/seasonalCourse";
import type { BarMode } from "@shared/barMode";
import { isoAddDays } from "@shared/seasonalScan";
import { widenBear } from "./bullBearMultiple";

export type Bars = { date: string; close: number }[];
export interface GroupRange { bear: number; mid: number; bull: number; n: number }

const q = (s: number[], p: number) => { const pos = (s.length - 1) * p, lo = Math.floor(pos), hi = Math.ceil(pos); return s[lo] + (s[hi] - s[lo]) * (pos - lo); };
const shiftYears = (iso: string, j: number) => `${+iso.slice(0, 4) - j}${iso.slice(4)}`.replace(/-02-29$/, "-02-28");

/** A metric's change definition (docs/metric-expansion-plan.md §3.5); omitted = % change (price). */
export type RangeChange = { mode: "pct" | "level"; scale: number } | null | undefined;
/** Pricing per name, cached by the bars object (and the change definition). */
const pricingCache = new WeakMap<Bars, Map<string, ReturnType<typeof barsPricingOn>>>();
function pricing(b: Bars, change?: RangeChange, bar?: BarMode) {
  const key = (change?.mode === "level" ? `l${change.scale}` : "p") + (bar && bar !== "daily" ? `|${bar}` : "");
  let m = pricingCache.get(b); if (!m) { m = new Map(); pricingCache.set(b, m); }
  let p = m.get(key); if (!p) { p = barsPricingOn(b, change, bar); m.set(key, p); } return p;
}

/** The group's mean excess % return over [s, e] (null when fewer than half the members price it). */
export function groupSpanReturn(bars: Record<string, Bars>, members: string[], s: string, e: string, change?: RangeChange, bar?: BarMode): number | null {
  const xs: number[] = [];
  for (const t of members) { const b = bars[t]; if (!b?.length) continue; const r = pricing(b, change, bar).returnFor(s, e); if (r != null && Number.isFinite(r)) xs.push(r); }
  return xs.length >= Math.max(2, Math.ceil(members.length / 2)) ? xs.reduce((a, c) => a + c, 0) / xs.length : null;
}

/**
 * Range of the group's excess return over [start, end] from the same span in past years. Only
 * years whose shifted span ENDED before `before` count (point-in-time in the walk-forward; today
 * on the panel). Null with fewer than `minYears` years.
 */
export function groupPeriodRange(bars: Record<string, Bars>, members: string[], start: string, end: string, before: string, qLo = 0.2, minYears = 5, maxYears = 20, change?: RangeChange, bar?: BarMode): GroupRange | null {
  const vals: number[] = [];
  for (let j = 1; j <= maxYears; j++) {
    const s = shiftYears(start, j), e = shiftYears(end, j);
    if (e >= before) continue;
    const v = groupSpanReturn(bars, members, s, e, change, bar);
    if (v !== null) vals.push(v);
  }
  if (vals.length < minYears) return null;
  vals.sort((a, b) => a - b);
  return { bear: q(vals, qLo), mid: q(vals, 0.5), bull: q(vals, 1 - qLo), n: vals.length };
}

/** Bear widened by k in log space (returns in %): (1 + bear)^k − 1 when bear < 0.
 *  `level` (a metric's level change, docs/metric-expansion-plan.md §3.5): linear, bear × k. */
export function widenRangeBear(bearPct: number, k: number, level = false): number {
  if (level) return Number.isFinite(bearPct) && bearPct < 0 && k > 0 ? bearPct * k : bearPct;
  return (widenBear(1, 1 + bearPct / 100, k) - 1) * 100;
}

/** Bull widened by k in log space (returns in %): (1 + bull)^k - 1 when bull > 0. `level`: bull × k. */
export function widenRangeBull(bullPct: number, k: number, level = false): number {
  if (!Number.isFinite(bullPct) || bullPct <= 0 || !(k > 0) || k === 1) return bullPct;
  if (level) return bullPct * k;
  return (Math.pow(1 + bullPct / 100, k) - 1) * 100;
}

/** The bull widening k that leaves `qHi` (e.g. 0.2) of realised outcomes ABOVE the bull: smallest k in
 *  [0.5, 4] (step 0.01) with share(realised > bull^k) <= qHi. `pairs` = [realised ratio, bull ratio]. */
export function fitBullWiden(pairs: [number, number][], qHi: number): number | null {
  if (pairs.length < 50) return null;
  const n = pairs.length;
  for (let k = 0.5; k <= 4.0001; k += 0.01) {
    let above = 0;
    for (const [r, br] of pairs) if (r > (br > 1 ? Math.pow(br, k) : br)) above++;
    if (above / n <= qHi) return Math.round(k * 100) / 100;
  }
  return 4;
}

export { isoAddDays };
