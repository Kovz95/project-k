// Ported from stockalert/apps/ui/web/lib/hooks/useIndicatorSeries.ts by scripts/stock-alerts-port.mjs.
// Generated: edit the original (or the script), not this copy.
import { useQuery } from "@tanstack/react-query";
import { getIndicatorSeries } from "@/stock-alerts/actions/scanner-actions";
import type { Timeframe } from "../../../../../server/stockAlerts/gen/price/v1/price";

/**
 * Fetches a ticker's bars + the series of every indicator its scan conditions
 * referenced. Enabled only while the chart modal is open.
 */
export function useIndicatorSeries(params: {
  ticker: string | null;
  timeframe: Timeframe;
  conditions: string[];
  enabled: boolean;
  maxBars?: number;
}) {
  const { ticker, timeframe, conditions, enabled, maxBars } = params;
  return useQuery({
    queryKey: ["indicator-series", ticker, timeframe, conditions, maxBars ?? 0],
    queryFn: () =>
      getIndicatorSeries({
        ticker: ticker as string,
        timeframe,
        conditions,
        maxBars,
      }),
    enabled: enabled && !!ticker,
    staleTime: 5 * 60 * 1000,
  });
}
