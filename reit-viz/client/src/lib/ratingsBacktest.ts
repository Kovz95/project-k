// The Ratings page's verdict backtest (components/RatingsBacktestModal.tsx, a name's Backtest button): Buy% (the share
// of Buy in the Buy / Hold / Sell analyst counts) sorted on each date into loved / unloved × rising / falling against
// its own history, and the forward returns after each state, on lib/siBacktest's kernel with the ratings labels. Moved
// here from the modal on 2026-12-26 as it stood, so the MCP connector's page run (ratings_verdict) runs the modal's own
// code. Pure.
import { downsampleSeries, finishedPeriods } from "@/lib/chartFrequency";
import { runSIVerdictBacktest, type SIBacktestResult, type SIBtParams, type SIState } from "@/lib/siBacktest";

// Ratings framing of the generic high/low × rising/falling states.
export const RATINGS_STATE_LABELS: Record<SIState, { label: string; thesis: string }> = {
  "high-rising":  { label: "Loved & rising",     thesis: "upgrades into consensus love — momentum vs crowding fight" },
  "high-falling": { label: "Loved & fading",     thesis: "downgrades from crowded love — de-rating risk (short)" },
  "low-rising":   { label: "Unloved & improving", thesis: "upgrade cycle from a hated base — classic long setup" },
  "low-falling":  { label: "Unloved & falling",  thesis: "capitulating coverage — no prior; data decides" },
  "mid":          { label: "Mid / flat",         thesis: "no percentile extreme, or flat trend at one — baseline" },
};

// Buy% moves in chunks (one analyst flip on ~15 analysts ≈ 7pp), so the trend
// window and deadband default wider than the short-interest equivalents.
export const DEFAULT_RATINGS_BT: SIBtParams = {
  pctileWindow: 504, hiPctile: 70, loPctile: 30, trendLookback: 63, deadband: 2,
  horizons: [21, 63, 126], stepDays: 5, minN: 8, primaryHorizon: 63,
};

/** Monthly-bar preset: windows/horizons in MONTHS (36mo pctile window, 1-bar
 *  step, 1/3/6-month horizons) — the kernel is bar-agnostic. */
export const MONTHLY_RATINGS_BT: SIBtParams = {
  pctileWindow: 24, hiPctile: 70, loPctile: 30, trendLookback: 3, deadband: 2,
  horizons: [1, 3, 6], stepDays: 1, minN: 8, primaryHorizon: 3,
  // Monthly bars: the daily 120/60-bar floors would null every backtest.
  minBars: 24, warmupBars: 12,
};

export interface TV { time: string; value: number }

/** Buy% on each date the Buy, Hold and Sell counts all have a value and add up to more than none. */
export function buyPctOf(buy: TV[], hold: TV[], sell: TV[]): TV[] {
  const hm = new Map(hold.map((p) => [p.time, p.value]));
  const sm = new Map(sell.map((p) => [p.time, p.value]));
  const buyPct: TV[] = [];
  for (const p of buy) {
    const hv = hm.get(p.time), sv = sm.get(p.time);
    if (!Number.isFinite(p.value) || hv == null || sv == null || !Number.isFinite(hv) || !Number.isFinite(sv)) continue;
    const tot = p.value + hv + sv;
    if (tot > 0) buyPct.push({ time: p.time, value: (p.value / tot) * 100 });
  }
  return buyPct;
}

/** The backtest on daily bars, or on finished calendar months; null when it has no result (the modal's "Not enough
 *  shared ratings/price history for these parameters"). */
export function ratingsBacktest(data: { buyPct: TV[]; close: TV[] }, params: SIBtParams, barMode: "daily" | "monthly"): SIBacktestResult | null {
  try {
    // Finished months only (F1): the month still forming is no month's reading yet (its "today" state is last month's).
    const days = (data.close as TV[]).slice(-60).map((p) => String(p.time));
    const sig = barMode === "monthly" ? (finishedPeriods(downsampleSeries(data.buyPct as any, "monthly"), "monthly", days) as TV[]) : data.buyPct;
    const px = barMode === "monthly" ? (finishedPeriods(downsampleSeries(data.close as any, "monthly"), "monthly", days) as TV[]) : data.close;
    return runSIVerdictBacktest(sig, px, params);
  } catch { return null; }
}
