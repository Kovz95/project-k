// Ported from stockalert/apps/ui/web/lib/hooks/usePortfolios.ts (the Next UI, deleted in P8 Step 5).
// The read only since plan L5: the portfolios are viz's lists, edited on the Lists page.
import { useQuery } from "@tanstack/react-query";
import { listPortfolios } from "@/stock-alerts/actions/portfolio-actions";

export const PORTFOLIOS_KEY = ["portfolios"] as const;

export function usePortfoliosList() {
  return useQuery({
    queryKey: [...PORTFOLIOS_KEY],
    queryFn: listPortfolios,
  });
}
