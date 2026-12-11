// The alert engine's scanner asked about viz tickers, for the Stock Screener's
// alert conditions (page and nightly run). Callable through the bridge as
// POST /api/sa/alert-scan-actions/<fn> (./index.ts).
//
// It answers for every name it was given: matched, checked without a match, or
// not checked and why. A name the engine couldn't read is never a silent "no".
import { Metadata } from "nice-grpc-common";
import { priceClient } from "../channel";
import { Timeframe } from "../gen/price/v1/price";
import { readScan, type AlertScanAnswer, type AlertScanRequest, type ScanTimeframe } from "./alert-scan";
import { alertSymbols, matchTickers } from "./alert-symbols";

export type * from "./alert-scan";

const MAX_TICKERS = 1000;
const MAX_CONDITIONS = 30;
/** The scanner's own cap (scanMaxLookback). */
const MAX_LOOKBACK_BARS = 250;
const TIMEOUT_MS = 10 * 60 * 1000;

const TIMEFRAMES: Record<ScanTimeframe, Timeframe> = {
  "1h": Timeframe.TIMEFRAME_HOURLY,
  "1d": Timeframe.TIMEFRAME_DAILY,
  "1wk": Timeframe.TIMEFRAME_WEEKLY,
  "1mo": Timeframe.TIMEFRAME_MONTHLY,
};

export async function scanTickers(req: AlertScanRequest): Promise<AlertScanAnswer> {
  const tickers = req?.tickers;
  if (!Array.isArray(tickers) || tickers.some((t) => typeof t !== "string")) throw new Error("tickers must be a list of symbols");
  if (tickers.length > MAX_TICKERS) throw new Error(`too many tickers (${tickers.length}, at most ${MAX_TICKERS})`);
  const timeframe = TIMEFRAMES[req.timeframe];
  if (!timeframe) throw new Error("unknown timeframe");
  const conditions = (Array.isArray(req.conditions) ? req.conditions : []).map((c) => String(c).trim()).filter(Boolean);
  if (!conditions.length) throw new Error("an alert condition has no tests in it");
  if (conditions.length > MAX_CONDITIONS) throw new Error(`too many tests (at most ${MAX_CONDITIONS})`);
  const lookback = Math.max(0, Math.min(MAX_LOOKBACK_BARS, Math.floor(Number(req.lookbackBars) || 0)));

  const { matched, unmatched } = matchTickers(tickers, await alertSymbols());
  const symbols = [...new Set(matched.map((m) => m.symbol))];
  // An empty list means "everything" to the scanner.
  if (!symbols.length) return readScan([], unmatched, { matches: [], checked: 0, unchecked: [], latestBar: "" }, req.timeframe);

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const res = await priceClient.runScan(
      { timeframe, conditions, combinationLogic: req.logic === "OR" ? "OR" : "AND", tickers: symbols, maxTickers: symbols.length, lookbackDays: lookback, pairs: [] },
      { signal: controller.signal, metadata: Metadata({ "grpc-timeout": "600S" }) },
    );
    if (res.errorMessage) throw new Error(res.errorMessage);
    return readScan(matched, unmatched, res, req.timeframe);
  } finally {
    clearTimeout(timer);
  }
}
