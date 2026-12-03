// The Stock Alerts section's own TanStack client, with the alert app's defaults
// (30 s staleTime, no refetch on focus). Viz's client keeps everything forever
// (staleTime: Infinity), which would freeze the alert data, and a separate
// client keeps the alert query keys out of viz's cache. It lives outside the
// section's lazy chunk because the app-wide inbox provider (P3) uses it too.
import { QueryClient } from "@tanstack/react-query";

export const stockAlertsQueryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 30 * 1000,
      refetchOnWindowFocus: false,
    },
  },
});
