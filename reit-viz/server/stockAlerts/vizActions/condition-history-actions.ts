// "How did this do before?" on Add Alert and the Scanner's results: every past
// bar a set of conditions turned true on for one name or ratio, and the returns
// after it beside any day's. The maths is the price service's
// (stockalert/apps/grpc/price_service/condition_history.go). Callable through
// the bridge as POST /api/sa/condition-history-actions/<fn> (./index.ts).
import { Metadata } from "nice-grpc-common";
import { priceClient } from "../channel";
import { Timeframe } from "../gen/price/v1/price";

export type ConditionHistoryRequest = {
  /** The alert database's symbols, as the form and the Scanner hold them. */
  ticker: string;
  /** Set for a ratio: ticker / ticker2. */
  ticker2?: string;
  /** The alert's own timeframe: the bars that are stepped through. */
  timeframe: string;
  /** One list per timeframe. */
  groups: { timeframe: string; conditions: string[]; logic?: string }[];
  /** How the groups combine. */
  logic?: string;
};

/** Percentages; null where there's nothing to work out. */
export type ConditionHistoryStats = { n: number; mean: number | null; median: number | null; up: number | null };

export type ConditionHistory = {
  /** Newest first. `returns` has one entry per horizon, null when that day hasn't come yet. */
  fires: { bar: string; entryDate: string; close: number; returns: (number | null)[] }[];
  horizons: { days: number; signal: ConditionHistoryStats; anyDay: ConditionHistoryStats }[];
  from: string;
  to: string;
  barsTested: number;
  barsTrue: number;
  trueNow: boolean;
};

const TIMEOUT_MS = 2 * 60 * 1000;

/** Every spelling the form, the Scanner and stored alerts use. */
function timeframeOf(tf: string): Timeframe {
  switch (tf.trim().toLowerCase()) {
    case "1h": case "1hr": case "hourly": return Timeframe.TIMEFRAME_HOURLY;
    case "1wk": case "1w": case "weekly": return Timeframe.TIMEFRAME_WEEKLY;
    case "1mo": case "1m": case "monthly": return Timeframe.TIMEFRAME_MONTHLY;
    case "1d": case "daily": return Timeframe.TIMEFRAME_DAILY;
    default: throw new Error(`unknown timeframe "${tf}"`);
  }
}

const finite = (v: number) => (Number.isFinite(v) ? v : null);

export async function getConditionHistory(req: ConditionHistoryRequest): Promise<ConditionHistory> {
  const ticker = String(req?.ticker ?? "").trim();
  if (!ticker) throw new Error("pick a ticker first");
  const groups = (Array.isArray(req.groups) ? req.groups : [])
    .map((g) => ({ timeframe: String(g.timeframe), combinationLogic: g.logic || "AND", conditions: (g.conditions ?? []).map((c) => String(c).trim()).filter(Boolean) }))
    .filter((g) => g.conditions.length);
  if (!groups.length) throw new Error("add a condition first");
  const timeframe = timeframeOf(req.timeframe);
  // One list on the alert's own timeframe is a plain alert; anything else is a grouped one.
  const plain = groups.length === 1 && timeframeOf(groups[0].timeframe) === timeframe;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const res = await priceClient.getConditionHistory(
      {
        ticker,
        ticker2: String(req.ticker2 ?? "").trim(),
        timeframe,
        conditions: plain ? groups[0].conditions : [],
        combinationLogic: plain ? groups[0].combinationLogic : "",
        mixedTimeframeParams: plain ? undefined : { timeframeGroups: groups, interGroupLogic: req.logic === "OR" ? "OR" : "AND" },
      },
      { signal: controller.signal, metadata: Metadata({ "grpc-timeout": "120S" }) },
    );
    if (res.errorMessage) throw new Error(res.errorMessage);
    return {
      fires: res.fires.map((f) => ({ bar: f.bar, entryDate: f.entryDate, close: f.close, returns: f.returns.map(finite) })).reverse(),
      horizons: res.horizons.map((h) => ({
        days: h.days,
        signal: { n: h.n, mean: finite(h.mean), median: finite(h.median), up: finite(h.up) },
        anyDay: { n: h.allN, mean: finite(h.allMean), median: finite(h.allMedian), up: finite(h.allUp) },
      })),
      from: res.from,
      to: res.to,
      barsTested: res.barsTested,
      barsTrue: res.barsTrue,
      trueNow: res.trueNow,
    };
  } finally {
    clearTimeout(timer);
  }
}
