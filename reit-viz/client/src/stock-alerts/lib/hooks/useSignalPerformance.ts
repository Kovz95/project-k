// Ported from stockalert/apps/ui/web/lib/hooks/useSignalPerformance.ts by scripts/stock-alerts-port.mjs.
// Generated: edit the original (or the script), not this copy.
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
