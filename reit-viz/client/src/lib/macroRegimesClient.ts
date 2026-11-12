// Client-side regime computation shared by the Regimes page's inline fallback and
// its worker (docs/macro-regimes-plan.md): rows for composites / outside-workbook
// names, single or crossed regimes, while-in and after-start stats.
import {
  regimeTimeline, crossTimeline, labelDates, statesForReturns, regimeStats, afterStats, flattenStats, flattenAfter,
  dailyReturns, sensitivityGrid, type KnownPoint, type RegimeSpec, type Timeline,
} from "@shared/macroRegimes";

export { sensitivityGrid, dailyReturns };
export type { KnownPoint, RegimeSpec };

export function buildTimeline(known: KnownPoint[], spec: RegimeSpec, end: string, known2?: KnownPoint[] | null, spec2?: RegimeSpec | null): Timeline {
  const t1 = regimeTimeline(known, spec, end);
  return spec2 && known2 ? crossTimeline(t1, regimeTimeline(known2, spec2, end)) : t1;
}

export function computeRegimeRows(p: { known: KnownPoint[]; spec: RegimeSpec; known2?: KnownPoint[] | null; spec2?: RegimeSpec | null; end: string; items: { key: string; dates: string[]; closes: number[] }[] }) {
  const tl = buildTimeline(p.known, p.spec, p.end, p.known2, p.spec2);
  const single = !p.spec2;
  const out: Record<string, Record<string, number | null>> = {};
  for (const it of p.items) {
    const lab = labelDates(it.dates, tl);
    out[it.key] = {
      ...flattenStats(regimeStats(dailyReturns(it.closes), statesForReturns(lab), null, { nStates: tl.nStates, luck: single })),
      ...flattenAfter(afterStats(it.closes, lab, null, tl.nStates), single),
    };
  }
  return out;
}
