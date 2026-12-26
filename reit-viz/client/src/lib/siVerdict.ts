// The Short Interest page's verdict backtest (components/SIBacktestModal.tsx, a name's Backtest button): short interest
// (the workbook's, or FINRA's) sorted on each date into high / low x rising / falling against its own history, and the
// forward returns after each state, on lib/siBacktest's kernel. Its monthly preset and its run on daily bars or on
// finished calendar months moved here from the modal on 2026-12-26 as they stood, so the MCP connector's page run
// (si_verdict) runs the modal's own code. Pure.
import { downsampleSeries, finishedPeriods } from "@/lib/chartFrequency";
import { runSIVerdictBacktest, type SIBacktestResult, type SIBtParams } from "@/lib/siBacktest";

/** Monthly-bar preset: windows/horizons in MONTHS (36mo pctile window, 1-bar
 *  step, 1/3/6-month horizons) — the kernel is bar-agnostic. */
export const MONTHLY_SI_BT: SIBtParams = {
  pctileWindow: 36, hiPctile: 70, loPctile: 30, trendLookback: 1, deadband: 0.1,
  horizons: [1, 3, 6], stepDays: 1, minN: 8, primaryHorizon: 3,
  // ~3y of SI history ≈ 36 monthly bars — the daily floors (120/60 bars)
  // would null every monthly backtest.
  minBars: 24, warmupBars: 12,
};

export interface TV { time: string; value: number }

/** The backtest on daily bars, or on finished calendar months; null when it has no result (the modal's "Not enough
 *  shared SI/price history for these parameters"). */
export function siVerdictBacktest(data: { si: TV[]; close: TV[] }, params: SIBtParams, barMode: "daily" | "monthly"): SIBacktestResult | null {
  try {
    // Finished months only (F1): the month still forming is no month's reading yet (its "today" state is last month's).
    const days = (data.close as TV[]).slice(-60).map((p) => String(p.time));
    const sig = barMode === "monthly" ? (finishedPeriods(downsampleSeries(data.si as any, "monthly"), "monthly", days) as TV[]) : data.si;
    const px = barMode === "monthly" ? (finishedPeriods(downsampleSeries(data.close as any, "monthly"), "monthly", days) as TV[]) : data.close;
    return runSIVerdictBacktest(sig, px, params);
  } catch { return null; }
}
