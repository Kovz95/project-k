// The Ratings verdict backtest's history (components/RatingsBacktestModal.tsx): a name's Buy, Hold and Sell analyst
// counts made Buy%, and its closes, as the modal loads them. Moved here from the modal on 2026-12-26 as it stood, so the
// MCP connector's page run (ratings_verdict) loads what the modal loads.
import { getMetricSeries } from "@/lib/dataService";
import { buyPctOf, type TV } from "@/lib/ratingsBacktest";

export async function loadRatingsBacktestData(ticker: string): Promise<{ buyPct: TV[]; close: TV[] }> {
  const [buy, hold, sell, close] = await Promise.all([
    getMetricSeries(ticker, "Buy Ratings", { slim: true }),
    getMetricSeries(ticker, "Hold Ratings", { slim: true }),
    getMetricSeries(ticker, "Sell Ratings", { slim: true }),
    getMetricSeries(ticker, "close", { slim: true }),
  ]);
  return { buyPct: buyPctOf(buy, hold, sell), close };
}
