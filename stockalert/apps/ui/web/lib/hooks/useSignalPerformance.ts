"use client";

import { useQuery } from "@tanstack/react-query";
import { getSignalPerformance } from "@/actions/signal-performance-actions";

export function useSignalPerformance(horizonDays: number) {
  return useQuery({
    queryKey: ["signal-performance", horizonDays],
    queryFn: () => getSignalPerformance({ horizonDays }),
    staleTime: 5 * 60_000,
  });
}
