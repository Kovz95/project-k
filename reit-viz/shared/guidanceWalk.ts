/**
 * Guidance walk (docs/fundamentals-integration-plan.md, Phase D / P5) — pure
 * math over a company's "guidance as issued" prints and its fiscal-year
 * actuals. Shared by the derived metrics (shared/derivedMetrics), the Event
 * Lab "Guidance" family and the Universal `fund.vs_guidance_mid` signal.
 *
 * Convention (verified on the uploaded sheets 2026-10-30 — DLR's own "vs
 * initial guidance" row reproduces to the basis point under it): a guidance
 * print stamped on a quarter's report date guides the fiscal year that
 * quarter belongs to, EXCEPT the Q4 print, which carries NEXT year's guidance
 * (companies issue the new year's outlook with fourth-quarter results). So
 * the fiscal year a print targets is the one containing (period end + 3
 * months), and the year's INITIAL guidance is its first print — the Q4 print
 * of the prior year.
 *
 * Period ends are YYYYMMDD numbers (the fundamentals' companion series).
 */
import { shiftPeriodEnd } from "./fundamentalTransforms";

export interface GuidancePrint {
  /** bar index of the print */
  idx: number;
  /** period end of the quarter the print was reported with (YYYYMMDD) */
  periodEnd: number;
  low: number | null;
  high: number | null;
  mid: number;
}
export interface FyActual { idx: number; periodEnd: number; value: number }

export interface FyWalk {
  /** fiscal-year end the guidance targets (YYYYMMDD) */
  fyEnd: number;
  prints: GuidancePrint[];
  initial: GuidancePrint;
  /** the initial IS the year's issuance (the prior Q4 print); false when the data starts mid-year and the
   *  "initial" is merely the first print on file — the actual-vs-initial series skips such years, as a
   *  sheet's own "vs initial guidance" row does */
  initialIsTrue: boolean;
  latest: GuidancePrint;
  /** midpoint moves between consecutive prints */
  raises: number;
  cuts: number;
  /** latest midpoint vs the initial one (decimal; 0 at issuance) */
  midVsInitial: number | null;
  actual: FyActual | null;
  /** FY actual vs the initial / latest midpoint (decimal) */
  actualVsInitial: number | null;
  actualVsLatest: number | null;
}

const monthEndDay = (y: number, m: number): number => new Date(Date.UTC(y, m, 0)).getUTCDate();

/** Fiscal-year end (YYYYMMDD) of the fiscal year that contains the month of `yyyymmdd`. */
export function fiscalYearEndFor(yyyymmdd: number, fyeMonth: number): number {
  const y = Math.floor(yyyymmdd / 10000);
  const m = Math.floor((yyyymmdd % 10000) / 100);
  const fy = m <= fyeMonth ? y : y + 1;
  return fy * 10000 + fyeMonth * 100 + monthEndDay(fy, fyeMonth);
}

/** The fiscal year a guidance print targets: the one containing the quarter AFTER the one it was reported with. */
export const targetFiscalYearEnd = (periodEnd: number, fyeMonth: number): number => fiscalYearEndFor(shiftPeriodEnd(periodEnd, -3), fyeMonth);

/** Midpoint of a low/high pair (either alone when the other is missing). */
export function midpointOf(low: number | null | undefined, high: number | null | undefined): number | null {
  const l = low != null && Number.isFinite(low) ? low : null, h = high != null && Number.isFinite(high) ? high : null;
  if (l != null && h != null) return (l + h) / 2;
  return l ?? h;
}

const pct = (a: number, b: number): number | null => (b !== 0 && Number.isFinite(a) && Number.isFinite(b) ? a / Math.abs(b) - 1 : null);

/** Group the prints by the fiscal year they target and join each year's actual. */
export function buildGuidanceWalk(prints: GuidancePrint[], actuals: FyActual[], fyeMonth: number): FyWalk[] {
  const byFy = new Map<number, GuidancePrint[]>();
  for (const p of [...prints].sort((a, b) => a.idx - b.idx)) {
    if (!Number.isFinite(p.mid)) continue;
    const fy = targetFiscalYearEnd(p.periodEnd, fyeMonth);
    byFy.set(fy, [...(byFy.get(fy) ?? []), p]);
  }
  const actualByEnd = new Map(actuals.filter((a) => Number.isFinite(a.value)).map((a) => [a.periodEnd, a]));
  const out: FyWalk[] = [];
  for (const [fyEnd, ps] of [...byFy.entries()].sort((a, b) => a[0] - b[0])) {
    let raises = 0, cuts = 0;
    for (let i = 1; i < ps.length; i++) {
      if (ps[i].mid > ps[i - 1].mid) raises++;
      else if (ps[i].mid < ps[i - 1].mid) cuts++;
    }
    const initial = ps[0], latest = ps[ps.length - 1];
    const actual = actualByEnd.get(fyEnd) ?? null;
    out.push({
      fyEnd, prints: ps, initial, initialIsTrue: initial.periodEnd === shiftPeriodEnd(fyEnd, 12), latest, raises, cuts,
      midVsInitial: pct(latest.mid, initial.mid),
      actual,
      actualVsInitial: actual ? pct(actual.value, initial.mid) : null,
      actualVsLatest: actual ? pct(actual.value, latest.mid) : null,
    });
  }
  return out;
}

/** [idx, midpoint ÷ the year's initial midpoint − 1] at every guidance print (0 at the initial). */
export function midVsInitialPairs(prints: GuidancePrint[], fyeMonth: number): [number, number][] {
  const out: [number, number][] = [];
  for (const w of buildGuidanceWalk(prints, [], fyeMonth)) for (const p of w.prints) { const v = pct(p.mid, w.initial.mid); if (v != null) out.push([p.idx, v]); }
  return out.sort((a, b) => a[0] - b[0]);
}

/** [idx of the FY actual print, actual ÷ initial midpoint − 1] for every fiscal year with both and a TRUE initial
 *  (its prior-Q4 print on file). */
export function actualVsInitialPairs(prints: GuidancePrint[], actuals: FyActual[], fyeMonth: number): [number, number][] {
  const out: [number, number][] = [];
  for (const w of buildGuidanceWalk(prints, actuals, fyeMonth)) if (w.initialIsTrue && w.actual && w.actualVsInitial != null) out.push([w.actual.idx, w.actualVsInitial]);
  return out.sort((a, b) => a[0] - b[0]);
}

/** [idx, raises so far this fiscal year] at every guidance print (0 at the initial). */
export function raisesYtdPairs(prints: GuidancePrint[], fyeMonth: number): [number, number][] {
  const out: [number, number][] = [];
  for (const w of buildGuidanceWalk(prints, [], fyeMonth)) {
    let n = 0;
    w.prints.forEach((p, i) => { if (i > 0 && p.mid > w.prints[i - 1].mid) n++; out.push([p.idx, n]); });
  }
  return out.sort((a, b) => a[0] - b[0]);
}

/** Join sparse [idx, value] series into guidance prints: the midpoint row when
 *  present, else the low/high average; low/high ride along for the band. */
export function guidancePrintsFrom(
  periodEndAt: (idx: number) => number | undefined,
  mid?: [number, number][] | null,
  low?: [number, number][] | null,
  high?: [number, number][] | null,
): GuidancePrint[] {
  const lowAt = new Map(low ?? []), highAt = new Map(high ?? []);
  const idxs = new Set<number>([...(mid ?? []).map(([i]) => i), ...lowAt.keys(), ...highAt.keys()]);
  const midAt = new Map(mid ?? []);
  const out: GuidancePrint[] = [];
  for (const idx of [...idxs].sort((a, b) => a - b)) {
    const end = periodEndAt(idx);
    if (end === undefined) continue;
    const l = lowAt.get(idx) ?? null, h = highAt.get(idx) ?? null;
    const m = midAt.get(idx) ?? midpointOf(l, h);
    if (m == null || !Number.isFinite(m)) continue;
    out.push({ idx, periodEnd: end, low: l, high: h, mid: m });
  }
  return out;
}
