// Ported from stockalert/apps/ui/web/lib/hooks/useResponseAnalogs.ts (the Next UI, deleted in P8 Step 5).
import { useQuery } from "@tanstack/react-query";
import { getResponseAnalogs } from "@/stock-alerts/actions/scanner-actions";
import type { Timeframe } from "../../../../../server/stockAlerts/gen/price/v1/price";

export { isResponseAnalogCondition } from "@/stock-alerts/app/scanner/_components/responseAnalogRows";

/**
 * Fetches the analog legs behind an ind_response_* value for one ticker.
 * Enabled only while the chart modal is open and the condition qualifies.
 */
export function useResponseAnalogs(params: {
  ticker: string | null;
  timeframe: Timeframe;
  condition: string | null;
  /** Bar to explain (the scan's match date); null = latest. */
  barTime?: string | null;
  enabled: boolean;
}) {
  const { ticker, timeframe, condition, barTime, enabled } = params;
  return useQuery({
    queryKey: ["response-analogs", ticker, timeframe, condition, barTime ?? ""],
    queryFn: () =>
      getResponseAnalogs({ ticker: ticker as string, timeframe, condition: condition as string, barTime: barTime ?? undefined }),
    enabled: enabled && !!ticker && !!condition,
    staleTime: 5 * 60 * 1000,
  });
}
