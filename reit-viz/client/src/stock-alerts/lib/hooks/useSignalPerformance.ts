// Ported from stockalert/apps/ui/web/lib/hooks/useSignalPerformance.ts (the Next UI, deleted in P8 Step 5).
import { useQuery } from "@tanstack/react-query";
import { getSignalPerformance } from "@/stock-alerts/actions/signal-performance-actions";

export function useSignalPerformance(
  horizonDays: number,
  lookbackDays = 90,
  topAlerts = 5
) {
  return useQuery({
    queryKey: ["signal-performance", horizonDays, lookbackDays, topAlerts],
    queryFn: () => getSignalPerformance({ horizonDays, lookbackDays, topAlerts }),
    staleTime: 5 * 60_000,
  });
}
