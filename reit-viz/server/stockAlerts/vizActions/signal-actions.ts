// Signal Performance and the Dashboard's signal parts: how each signal did, and
// every signal together (reit-viz/docs/signal-performance-and-direction-ranks-plan.md).
// The fires and their returns come from PriceService.GetSignalFires; the tables are
// worked out in ../signals/compute.ts.
//
// Written in viz, not ported from the Next UI. Callable through the bridge as
// POST /api/sa/signal-actions/<fn> (./index.ts).
import type { SignalRead } from "@shared/signalStats";
import {
  dashboardSignals, lastSignals, signalDetail, signalStocks, signalTable,
  type DashboardSignals, type LastSignal, type SignalDetail, type SignalFilter, type SignalTable, type StockRow,
} from "../signals/compute";
import { loadSignals, saveRead, trendAtFire } from "../signals/source";

export type {
  BreakdownRow, DashboardSignals, LastSignal, SignalDetail, SignalFilter, SignalInfo, SignalSource, SignalTable, SignalTableRow, SignalTrigger, SignalVerdict, StockRow, TrendSplit,
} from "../signals/compute";
export type { HorizonStats, SignalRead, Verdict } from "@shared/signalStats";

export type SignalQuery = SignalFilter & {
  /** "all" | "hourly" | "daily" | "weekly" | "monthly" */
  timeframe: string;
  /** Also the signals no alert watches for any more. */
  retired?: boolean;
};

function check(q: SignalQuery): SignalQuery {
  if (q?.source !== "live" && q?.source !== "replay") throw new Error("source must be live or replay");
  if (q.windowDays !== null && !(Number.isInteger(q.windowDays) && q.windowDays > 0)) throw new Error("windowDays must be a number of days, or null for everything");
  return { ...q, names: q.names || "all", timeframe: q.timeframe || "all" };
}

export async function getSignalTable(query: SignalQuery): Promise<SignalTable> {
  const q = check(query);
  return signalTable(await loadSignals(q.retired === true), q, q.timeframe);
}

/** One signal's record. `horizon`: the trading days the breakdowns are measured at. */
export async function getSignalDetail(id: string, query: SignalQuery, horizon: number): Promise<SignalDetail> {
  const q = check(query);
  const book = await loadSignals(q.retired === true);
  return signalDetail(book, q, id, horizon, await trendAtFire(book, id));
}

export async function getSignalStocks(query: SignalQuery, horizon: number): Promise<StockRow[]> {
  const q = check(query);
  return signalStocks(await loadSignals(false), q, q.timeframe, horizon);
}

export async function getDashboardSignals(timeZone?: string): Promise<DashboardSignals> {
  let day: Intl.DateTimeFormat;
  try {
    day = new Intl.DateTimeFormat("en-CA", { timeZone: timeZone || "UTC", year: "numeric", month: "2-digit", day: "2-digit" });
  } catch {
    throw new Error(`Unknown time zone ${timeZone}`);
  }
  return dashboardSignals(await loadSignals(true), (ms) => day.format(ms));
}

/** The newest signal that fired for each stock or pair ("A/B"), by alert symbol. */
export async function getLastSignals(): Promise<Record<string, LastSignal>> {
  return lastSignals(await loadSignals(false));
}

/** Reads a signal up, down or not at all from now on; null goes back to the default. */
export async function setSignalRead(id: string, read: SignalRead | null): Promise<void> {
  await saveRead(id, read);
}
