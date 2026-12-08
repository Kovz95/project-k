// "Open in Charts" for the alert pages (merge plan P7). (The alert app's Next
// UI had a lib/chart-link.tsx that rendered nothing; the ported pages import
// this instead.) A click opens the alert's ticker (or ratio) on viz's Charts
// page as a research view (lib/chartIndicatorHandoff): the user's own layout is
// parked, Charts shows "← Back", the indicators viz draws the same way as the
// alert app (viz/condition-indicators.ts) are added, and the trigger gets a
// marker.

import * as React from "react";
import { LineChart } from "lucide-react";
import { toast } from "sonner";
import { useQueryClient } from "@tanstack/react-query";
import { sendConfigToCharts } from "@/lib/chartIndicatorHandoff";
import type { ChartSignal } from "@/lib/chartBridge";
import { getFullStockMetadata, type FullStockMetadataRow } from "@/stock-alerts/actions/stock-database-actions";
import { STOCK_DATABASE_METADATA_KEY } from "@/stock-alerts/lib/hooks/useStockDatabase";
import { toChartSymbol } from "./symbols";
import { conditionIndicators } from "./condition-indicators";
import { sendToMainWindow } from "./main-window";
import { isInboxPopout } from "@/lib/popout";
import { isPhoneApp } from "@/lib/phoneApp";

export type ChartLinkProps = {
  ticker: string;
  ticker2?: string;
  exchange?: string;
  isin?: string;
  timeframe?: string;
  conditions?: string[];
  triggeredAt?: string | null;
  source: string;
  className?: string;
};

type Resolved = { symbol: string } | { error: string };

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

export function ChartLink({ ticker, ticker2, exchange, isin, timeframe, conditions, triggeredAt, source, className }: ChartLinkProps) {
  const queryClient = useQueryClient();
  const [busy, setBusy] = React.useState(false);
  const legs = ticker2 ? [ticker, ticker2] : [ticker];
  const name = legs.map((t) => t.toUpperCase()).join("/");
  // Charts is a desktop page: the phone app (docs/phone-app-plan.md) leaves it out.
  if (!ticker.trim() || isPhoneApp) return null;

  /** One leg's Yahoo symbol. The ISIN, when only it can name the listing, comes from the
   *  card or from the alert app's symbol list (the cache Add Alert and the Scanner fill). */
  const resolve = async (fmp: string, knownIsin?: string, knownExchange?: string): Promise<Resolved> => {
    let meta: FullStockMetadataRow | undefined;
    let ex = knownExchange ?? "";
    let code = knownIsin ?? "";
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
  };

  const open = async (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (busy) return;
    setBusy(true);
    try {
      // A ratio's legs come from the alert, whose exchange is its first leg's: look the second up.
      const first = await resolve(ticker, isin, exchange);
      const second = ticker2 ? await resolve(ticker2) : null;
      const bad = [first, second].find((r): r is { error: string } => !!r && "error" in r);
      if (bad) {
        toast.error(`Can't open ${name} on Charts`, { description: bad.error });
        return;
      }
      const a = (first as { symbol: string }).symbol;
      const b = second ? (second as { symbol: string }).symbol : null;
      const { indicators, omitted } = conditionIndicators(conditions ?? [], timeframe);
      const day = triggeredAt ? triggeredAt.slice(0, 10) : "";
      const signals: ChartSignal[] = day ? [{ date: day, label: "Alert triggered", type: "stock-alert" }] : [];
      const label = `${name} · Stock Alerts ${source}${omitted.length ? ` (not drawn: ${omitted.join(", ")})` : ""}`;
      const payload = {
        ticker: b ? `${a}/${b}` : a,
        ...(b ? { series: { kind: "ratio" as const, a, b, metric: "close" } } : {}),
        label,
        source: `Stock Alerts · ${source}`,
        indicators,
        signals,
      };
      // The Inbox pop-out has no Charts: the viz window it came from opens it.
      if (isInboxPopout) sendToMainWindow({ type: "stock-alerts:charts", payload });
      else sendConfigToCharts(payload);
    } finally {
      setBusy(false);
    }
  };

  return (
    <button
      type="button"
      onClick={open}
      disabled={busy}
      className={`inline-flex items-center justify-center rounded-md text-muted-foreground hover:text-primary disabled:opacity-50 ${className ?? "h-7 w-7"}`}
      title={`Open ${name} on Charts`}
      aria-label={`Open ${name} on Charts`}
      data-testid="sa-open-in-charts"
    >
      <LineChart className="h-4 w-4" />
    </button>
  );
}
