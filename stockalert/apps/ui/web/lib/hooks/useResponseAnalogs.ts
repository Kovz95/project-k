"use client";

import { useQuery } from "@tanstack/react-query";
import { getResponseAnalogs } from "@/actions/scanner-actions";
import type { Timeframe } from "../../../../../gen/ts/price/v1/price";

/** True when a serialized condition uses an ind_response_* / ind_leg_* operand. */
export function isResponseAnalogCondition(condition: string): boolean {
  return /\bind_(response_pctile|response_ratio|leg_price_pct|leg_move|leg_bars|leg_dir|leg_analogs)\s*\(/i.test(
    condition
  );
}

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
