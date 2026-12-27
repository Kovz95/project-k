// Yield Correlation › Spread TA's indicators on a Treasury curve spread, moved as they stood out of
// pages/yieldcorr/SpreadTA.tsx so the connector's run (server/alerts/pageRuns.ts, `research-spread-technicals`)
// computes them with the tab's own code. All in spread units (% points); the tab shows them ×100 as bps.

import { computeBollingerBands, computeMACD, computeRSI, demaSeries, emaSeries, smaSeries, temaSeries, wmaSeries } from "@/lib/engine/charts";
import { SPREAD_MAS } from "@/lib/spreadTaChoices";

export const MA_FN: Record<string, (v: number[], p: number) => (number | null)[]> = { sma: smaSeries, ema: emaSeries, wma: wmaSeries, dema: demaSeries, tema: temaSeries };
export type Pt = { time: string; value: number };

/** The tab's indicators on the spread's points. */
export function spreadIndicators(pts: Pt[]) {
  const values = pts.map((p) => p.value);
  const ma: Record<string, Pt[]> = {};
  for (const d of SPREAD_MAS) {
    const s = MA_FN[d.type](values, d.period);
    ma[d.key] = pts.flatMap((p, i) => (s[i] != null && Number.isFinite(s[i]!) ? [{ time: p.time, value: s[i]! }] : []));
  }
  const bb = computeBollingerBands(pts, 20, 2);
  const macd = computeMACD(pts, 12, 26, 9);
  const rsi = computeRSI(pts, 14);
  return { ma, bb, macd, rsi };
}
