// Ported from stockalert/apps/ui/web/actions/signal-performance-actions.ts by scripts/stock-alerts-port.mjs.
// Generated: edit the original (or the script), not this copy.
import { alertClient } from "../channel";

/**
 * "Did the signals work?" — realized forward-return outcomes for triggered
 * alerts, read from the persisted signal_outcomes table (AlertService computes
 * and backfills it incrementally). Covers every trigger with daily price data in
 * the window, not just a recent sample.
 */
export type SignalPerformanceAlertData = {
  alertId: string;
  alertName: string;
  ticker: string;
  count: number;
  avgReturnPct: number;
  winRatePct: number;
};

export type SignalPerformance = {
  horizonDays: number;
  lookbackDays: number;
  /** Triggers with a realized return in the window. */
  maturedCount: number;
  avgReturnPct: number | null;
  medianReturnPct: number | null;
  winRatePct: number | null;
  perAlert: SignalPerformanceAlertData[];
  /** Outcomes computed/backfilled during this call. */
  computedNow: number;
};

export async function getSignalPerformance(opts?: {
  horizonDays?: number;
  lookbackDays?: number;
  topAlerts?: number;
}): Promise<SignalPerformance> {
  const horizonDays = opts?.horizonDays ?? 5;
  const lookbackDays = opts?.lookbackDays ?? 90;
  const topAlerts = opts?.topAlerts ?? 5;

  const res = await alertClient.getSignalPerformance({
    horizonDays,
    lookbackDays,
    topAlerts,
  });

  const matured = Number(res.maturedCount ?? 0);
  return {
    horizonDays: Number(res.horizonDays ?? horizonDays),
    lookbackDays: Number(res.lookbackDays ?? lookbackDays),
    maturedCount: matured,
    avgReturnPct: matured > 0 ? Number(res.avgReturnPct ?? 0) : null,
    medianReturnPct: matured > 0 ? Number(res.medianReturnPct ?? 0) : null,
    winRatePct: matured > 0 ? Number(res.winRatePct ?? 0) : null,
    perAlert: (res.perAlert ?? []).map((a) => ({
      alertId: a.alertId,
      alertName: a.alertName,
      ticker: a.ticker,
      count: Number(a.count ?? 0),
      avgReturnPct: Number(a.avgReturnPct ?? 0),
      winRatePct: Number(a.winRatePct ?? 0),
    })),
    computedNow: Number(res.computedNow ?? 0),
  };
}
