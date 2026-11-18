// Client-side regime computation shared by the Regimes page's inline fallback and
// its worker (docs/macro-regimes-plan.md): rows for composites / outside-workbook
// names, single or crossed regimes, while-in and after-start stats.
import {
  regimeTimeline, crossTimeline, labelDates, statesForReturns, regimeStats, afterStats, flattenStats, flattenAfter,
  dailyReturns, sensitivityGrid, timelineSummary, rankToday, regimeCourseAll, type KnownPoint, type RegimeSpec, type Timeline, type OutcomeChange,
} from "@shared/macroRegimes";

export { sensitivityGrid, dailyReturns };
export type { KnownPoint, RegimeSpec };
import type { BarMode } from "@shared/barMode";

export function buildTimeline(known: KnownPoint[], spec: RegimeSpec, end: string, known2?: KnownPoint[] | null, spec2?: RegimeSpec | null): Timeline {
  const t1 = regimeTimeline(known, spec, end);
  return spec2 && known2 ? crossTimeline(t1, regimeTimeline(known2, spec2, end)) : t1;
}

/** `change` (docs/metric-expansion-plan.md M2): a level-change outcome metric (basket metric
 *  bars); omitted = % (price, unchanged). */
export function computeRegimeRows(p: { known: KnownPoint[]; spec: RegimeSpec; known2?: KnownPoint[] | null; spec2?: RegimeSpec | null; end: string; items: { key: string; dates: string[]; closes: number[] }[]; change?: OutcomeChange | null; bar?: BarMode }) {
  // Items arrive on the view's bars (weekly / monthly already resampled); `bar` scales the engine.
  const bar = p.bar;
  const tl = buildTimeline(p.known, p.spec, p.end, p.known2, p.spec2);
  const single = !p.spec2;
  const sum = timelineSummary(tl);
  const today = sum.today;
  const oc = p.change?.mode === "level" ? p.change : undefined;
  const out: Record<string, Record<string, any>> = {};
  for (const it of p.items) {
    const lab = labelDates(it.dates, tl);
    const ret = dailyReturns(it.closes, oc);
    const rk = rankToday(ret, lab, today, tl.nStates, undefined, bar);
    out[it.key] = {
      // Only when the series reaches into today's spell (a stale one would measure an older spell).
      course: sum.since && it.dates[it.dates.length - 1] >= sum.since ? regimeCourseAll(it.closes, null, lab, today, oc, bar) : {},
      rankScore: rk.score, rankAvg: rk.avg, rankBlocks: rk.n,
      ...flattenStats(regimeStats(dailyReturns(it.closes, oc), statesForReturns(lab), null, { nStates: tl.nStates, luck: single, change: oc, bar })),
      ...flattenAfter(afterStats(it.closes, lab, null, tl.nStates, oc, bar), single),
    };
  }
  return out;
}
