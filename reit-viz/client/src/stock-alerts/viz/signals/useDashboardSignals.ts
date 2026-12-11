// The Dashboard's signal data: one call, shared by its cards, chart and tables.
import { useQuery } from "@tanstack/react-query";
import { useTimeZone } from "@/lib/timeZone";
import { getDashboardSignals } from "./signal-actions";
import { SIGNALS_KEY } from "./signal-bits";

export function useDashboardSignals() {
  const tz = useTimeZone();
  return useQuery({
    queryKey: [...SIGNALS_KEY, "dashboard", tz],
    queryFn: () => getDashboardSignals(tz),
    staleTime: 30_000,
    refetchInterval: 60_000,
    placeholderData: (prev) => prev,
  });
}
