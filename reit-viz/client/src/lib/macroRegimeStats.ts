// Macro › Regime quadrants: per-name stats by growth × inflation regime (moved out of
// pages/MacroRegime.tsx so tests can reach it).
//
// Metric runs (docs/metric-expansion-plan.md §3.8): `change` switches the monthly change rule.
//   absent (price)   → monthly % return; annualised geometric return, % up months (≥ 0), Sharpe
//                      — exactly the page's original code
//   { mode: "pct" }  → monthly % change of the metric; same annualised / Sharpe maths, % of
//                      months it rose (> 0: a step-held metric's flat months are not "up")
//   { mode: "level"} → monthly level change × scale (bp for a yield, CLIENT units: decimal-
//                      percent metrics arrive ×100, so scale 100); `annualizedReturn` holds the
//                      AVERAGE MONTHLY CHANGE in that unit, totalReturn the summed change, and
//                      Sharpe is NaN (a return-over-vol ratio means nothing for a level series)
import { changeOf, type ChangeMode } from "@shared/metricChange";

export type CoarseRegime = "GOLDILOCKS" | "REFLATION" | "STAGFLATION" | "DEFLATION";

export interface TickerRegimeStat {
  ticker: string;
  regime: CoarseRegime;
  monthsObserved: number;
  /** Price / % mode: annualised return or change (%). Level mode: average monthly change (unit). */
  annualizedReturn: number;
  hitRate: number;
  /** NaN in level mode. */
  sharpe: number;
  totalReturn: number;
}

export interface RegimeChange { mode: ChangeMode; scale: number }

export function computeTickerRegimeStats(
  ticker: string,
  closeSeries: Array<{ time: string; value: number }>,
  classifications: ReadonlyArray<{ month: string; smoothedRegime: CoarseRegime }>,
  minObs = 6,
  change?: RegimeChange,
): TickerRegimeStat[] {
  if (change) return computeMetricRegimeStats(ticker, closeSeries, classifications, minObs, change);
  const monthToClose = new Map<string, number>();
  for (const pt of closeSeries) {
    if (Number.isFinite(pt.value) && pt.value > 0) monthToClose.set(pt.time.slice(0, 7), pt.value);
  }
  const prev = (m: Map<string, number>, k: string) => {
    const arr = [...m.entries()].sort((a, b) => a[0].localeCompare(b[0]));
    const idx = arr.findIndex(([key]) => key === k);
    return idx > 0 ? arr[idx - 1][1] : undefined;
  };
  const byRegime: Record<CoarseRegime, number[]> = { GOLDILOCKS: [], REFLATION: [], STAGFLATION: [], DEFLATION: [] };
  for (const cls of classifications) {
    const mo = cls.month.slice(0, 7);
    const cur = monthToClose.get(mo);
    if (cur !== undefined && Number.isFinite(cur)) {
      const pv = prev(monthToClose, mo);
      if (pv && pv > 0) byRegime[cls.smoothedRegime].push((cur / pv - 1) * 100);
    }
  }
  const stats: TickerRegimeStat[] = [];
  for (const [regime, returns] of Object.entries(byRegime) as [CoarseRegime, number[]][]) {
    if (returns.length < minObs) continue;
    const avg = returns.reduce((s, v) => s + v, 0) / returns.length;
    const variance = returns.reduce((s, v) => s + (v - avg) ** 2, 0) / returns.length;
    const stdDev = Math.sqrt(variance);
    const totalReturn = (returns.reduce((s, v) => s * (1 + v / 100), 1) - 1) * 100;
    const geoMonthly = Math.pow(1 + totalReturn / 100, 1 / returns.length) - 1;
    const annualizedReturn = (Math.pow(1 + geoMonthly, 12) - 1) * 100;
    const annVol = stdDev * Math.sqrt(12);
    const sharpe = annVol > 0 ? (annualizedReturn - 2) / annVol : 0;
    const hitRate = returns.filter(v => v >= 0).length / returns.length * 100;
    stats.push({ ticker, regime, monthsObserved: returns.length, annualizedReturn, hitRate, sharpe, totalReturn });
  }
  return stats;
}

function computeMetricRegimeStats(
  ticker: string,
  series: Array<{ time: string; value: number }>,
  classifications: ReadonlyArray<{ month: string; smoothedRegime: CoarseRegime }>,
  minObs: number,
  change: RegimeChange,
): TickerRegimeStat[] {
  const level = change.mode === "level";
  // Month-end value per month (pct mode needs a positive base; level mode takes any value).
  const monthVal = new Map<string, number>();
  for (const pt of series) {
    if (Number.isFinite(pt.value) && (level || pt.value > 0)) monthVal.set(pt.time.slice(0, 7), pt.value);
  }
  const months = [...monthVal.keys()].sort();
  const prevOf = new Map<string, number>();
  for (let i = 1; i < months.length; i++) prevOf.set(months[i], monthVal.get(months[i - 1])!);
  const byRegime: Record<CoarseRegime, number[]> = { GOLDILOCKS: [], REFLATION: [], STAGFLATION: [], DEFLATION: [] };
  for (const cls of classifications) {
    const mo = cls.month.slice(0, 7);
    const c = changeOf(prevOf.get(mo), monthVal.get(mo), change.mode, change.scale);
    if (c != null) byRegime[cls.smoothedRegime].push(c);
  }
  const stats: TickerRegimeStat[] = [];
  for (const [regime, ch] of Object.entries(byRegime) as [CoarseRegime, number[]][]) {
    if (ch.length < minObs) continue;
    const n = ch.length;
    const avg = ch.reduce((s, v) => s + v, 0) / n;
    const hitRate = ch.filter((v) => v > 0).length / n * 100;
    if (level) {
      stats.push({ ticker, regime, monthsObserved: n, annualizedReturn: avg, hitRate, sharpe: NaN, totalReturn: ch.reduce((s, v) => s + v, 0) });
      continue;
    }
    const stdDev = Math.sqrt(ch.reduce((s, v) => s + (v - avg) ** 2, 0) / n);
    const totalReturn = (ch.reduce((s, v) => s * (1 + v / 100), 1) - 1) * 100;
    const annualizedReturn = (Math.pow(1 + (Math.pow(1 + totalReturn / 100, 1 / n) - 1), 12) - 1) * 100;
    const annVol = stdDev * Math.sqrt(12);
    const sharpe = annVol > 0 ? (annualizedReturn - 2) / annVol : 0;
    stats.push({ ticker, regime, monthsObserved: n, annualizedReturn, hitRate, sharpe, totalReturn });
  }
  return stats;
}
