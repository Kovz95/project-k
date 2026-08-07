"use server";

import { getAuditLog } from "./audit-actions";
import { loadPriceData } from "./price-database-actions";

/**
 * "Did the signals work?" — for a sample of recent triggered evaluations, compute
 * the realized forward return (close on the trigger day vs the close N trading
 * days later) from daily prices, and aggregate. Computed on the fly from existing
 * RPCs (GetAuditLog + LoadPriceData); no separate outcome store.
 */
export type SignalPerformance = {
  horizonDays: number;
  lookbackDays: number;
  /** Triggered rows we looked at (most-recent-first, capped). */
  triggersSampled: number;
  /** Of those, how many had enough future price data to realize a return. */
  maturedCount: number;
  avgReturnPct: number | null;
  medianReturnPct: number | null;
  winRatePct: number | null;
  /** Per-alert breakdown, best average return first. */
  perAlert: {
    alertId: string;
    alertName: string;
    ticker: string;
    count: number;
    avgReturnPct: number;
    winRatePct: number;
  }[];
};

const TIMEFRAME_DAILY = 2; // Timeframe enum value
const DAY_MS = 86_400_000;
const dayIndex = (ms: number) => Math.floor(ms / DAY_MS);

export async function getSignalPerformance(opts?: {
  lookbackDays?: number;
  horizonDays?: number;
  sample?: number;
}): Promise<SignalPerformance> {
  const lookbackDays = Math.min(90, Math.max(1, opts?.lookbackDays ?? 90));
  const horizonDays = Math.min(60, Math.max(1, opts?.horizonDays ?? 5));
  const sample = Math.min(200, Math.max(1, opts?.sample ?? 200));

  const empty: SignalPerformance = {
    horizonDays,
    lookbackDays,
    triggersSampled: 0,
    maturedCount: 0,
    avgReturnPct: null,
    medianReturnPct: null,
    winRatePct: null,
    perAlert: [],
  };

  // 1. Most recent triggered evaluations.
  const log = await getAuditLog({
    days: lookbackDays,
    page: 1,
    pageSize: sample,
    sortField: "timestamp",
    sortDirection: "desc",
    statusFilter: "triggered",
  });
  const triggers = log.rows.filter((r) => r.ticker && r.timestamp);
  if (triggers.length === 0) return empty;

  // 2. Daily prices for the involved tickers over the needed window.
  const tickers = Array.from(new Set(triggers.map((t) => t.ticker)));
  const times = triggers.map((t) => new Date(t.timestamp as unknown as string).getTime());
  const start = new Date(Math.min(...times));
  start.setUTCDate(start.getUTCDate() - 4);
  const end = new Date(Math.max(...times));
  // Enough calendar days to cover `horizonDays` trading days plus weekends/holidays.
  end.setUTCDate(end.getUTCDate() + horizonDays * 2 + 10);

  const rows = await loadPriceData({
    timeframe: TIMEFRAME_DAILY,
    tickers,
    startDate: start,
    endDate: end,
    maxRows: 60_000,
    dayFilter: 1,
  });
  if (rows.length === 0) return { ...empty, triggersSampled: triggers.length };

  // 3. Per-ticker close series, ascending by date.
  const byTicker = new Map<string, { day: number; close: number }[]>();
  for (const r of rows) {
    if (!r.time || !(r.close > 0)) continue;
    const arr = byTicker.get(r.ticker) ?? [];
    arr.push({ day: dayIndex(new Date(r.time).getTime()), close: r.close });
    byTicker.set(r.ticker, arr);
  }
  for (const arr of byTicker.values()) arr.sort((a, b) => a.day - b.day);

  // 4. Forward return per trigger: entry = bar on the trigger day (or the last
  //    prior trading day), exit = `horizonDays` bars later.
  type Acc = { alertId: string; alertName: string; ticker: string; sum: number; wins: number; count: number };
  const perAlertMap = new Map<string, Acc>();
  const returns: number[] = [];

  for (const t of triggers) {
    const series = byTicker.get(t.ticker);
    if (!series || series.length === 0) continue;
    const tDay = dayIndex(new Date(t.timestamp as unknown as string).getTime());

    let entryIdx = -1;
    for (let i = 0; i < series.length; i++) {
      if (series[i].day <= tDay) entryIdx = i;
      else break;
    }
    if (entryIdx < 0) continue;
    const exitIdx = entryIdx + horizonDays;
    if (exitIdx >= series.length) continue; // not matured yet

    const entry = series[entryIdx].close;
    const exit = series[exitIdx].close;
    if (!(entry > 0)) continue;

    const ret = ((exit - entry) / entry) * 100;
    returns.push(ret);

    const key = t.alertId || `${t.ticker}:${t.alertName}`;
    const acc =
      perAlertMap.get(key) ??
      {
        alertId: t.alertId,
        alertName: t.alertName || t.stockName || t.ticker,
        ticker: t.ticker,
        sum: 0,
        wins: 0,
        count: 0,
      };
    acc.sum += ret;
    acc.count += 1;
    if (ret > 0) acc.wins += 1;
    perAlertMap.set(key, acc);
  }

  const maturedCount = returns.length;
  if (maturedCount === 0) return { ...empty, triggersSampled: triggers.length };

  const sum = returns.reduce((a, b) => a + b, 0);
  const wins = returns.filter((r) => r > 0).length;
  const sorted = [...returns].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  const median =
    sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];

  const perAlert = Array.from(perAlertMap.values())
    .map((a) => ({
      alertId: a.alertId,
      alertName: a.alertName,
      ticker: a.ticker,
      count: a.count,
      avgReturnPct: a.sum / a.count,
      winRatePct: (a.wins / a.count) * 100,
    }))
    .sort((a, b) => b.avgReturnPct - a.avgReturnPct);

  return {
    horizonDays,
    lookbackDays,
    triggersSampled: triggers.length,
    maturedCount,
    avgReturnPct: sum / maturedCount,
    medianReturnPct: median,
    winRatePct: (wins / maturedCount) * 100,
    perAlert,
  };
}
