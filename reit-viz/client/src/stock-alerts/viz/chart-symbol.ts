// An alert ticker's viz (Yahoo) symbol, for links that leave the section:
// "Open in Charts" (chart-link.tsx) and "Test this setup" (test-setup.tsx).

import * as React from "react";
import { useQueryClient } from "@tanstack/react-query";
import { getFullStockMetadata, type FullStockMetadataRow } from "@/stock-alerts/actions/stock-database-actions";
import { STOCK_DATABASE_METADATA_KEY } from "@/stock-alerts/lib/hooks/useStockDatabase";
import { toChartSymbol } from "./symbols";

export type ResolvedSymbol = { symbol: string } | { error: string };

/** A Yahoo symbol from an ISIN, through viz's Yahoo search (BSE India's numeric codes). */
async function symbolFromIsin(isin: string): Promise<string | null> {
  try {
    const res = await fetch(`/api/yahoo-search?q=${encodeURIComponent(isin)}`);
    const json = (await res.json()) as { results?: { symbol: string }[] };
    const hit = (json.results ?? []).find((r) => /\.(BO|NS)$/.test(r.symbol)) ?? json.results?.[0];
    return hit?.symbol ?? null;
  } catch {
    return null;
  }
}

/** One leg's Yahoo symbol. The ISIN, when only it can name the listing, comes from the
 *  caller or from the alert app's symbol list (the cache Add Alert and the Scanner fill). */
export function useChartSymbol(): (fmp: string, isin?: string, exchange?: string) => Promise<ResolvedSymbol> {
  const queryClient = useQueryClient();
  return React.useCallback(
    async (fmp, isin, exchange) => {
      let meta: FullStockMetadataRow | undefined;
      let ex = exchange ?? "";
      let code = isin ?? "";
      if (!ex || (!code && /^\d+\.NS$/i.test(fmp))) {
        try {
          const rows = await queryClient.fetchQuery({
            queryKey: STOCK_DATABASE_METADATA_KEY,
            queryFn: async () => {
              const r = await getFullStockMetadata();
              if ("error" in r) throw new Error(r.error);
              return r.data;
            },
            staleTime: 1000 * 60 * 5,
          });
          meta = rows.find((r) => r.symbol.toUpperCase() === fmp.toUpperCase());
        } catch {
          // without the list, the spelling rules alone
        }
        ex ||= meta?.exchange ?? "";
        code ||= meta?.isin ?? "";
      }
      const cs = toChartSymbol(fmp, ex, code);
      if (cs.kind === "symbol") return { symbol: cs.symbol };
      if (cs.kind === "none") return { error: cs.reason };
      const found = await symbolFromIsin(cs.isin);
      return found ? { symbol: found } : { error: `No Charts listing found for ${fmp} (ISIN ${cs.isin})` };
    },
    [queryClient],
  );
}
