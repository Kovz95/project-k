// "Open in Charts" for the alert pages (merge plan P7). (The alert app's Next
// UI had a lib/chart-link.tsx that rendered nothing; the ported pages import
// this instead.) A click opens the alert's ticker (or ratio) on viz's Charts
// page as a research view (lib/chartIndicatorHandoff): the user's own layout is
// parked, Charts shows "← Back", the indicators viz draws the same way as the
// alert app (viz/condition-indicators.ts) are added, the rest as the Alert
// indicator (the engine's own numbers on Charts' bars, step 6 part 2), and the
// trigger gets a marker. What has no line at all (a price level) is named in
// the research view's label.

import * as React from "react";
import { LineChart } from "lucide-react";
import { toast } from "sonner";
import { sendConfigToCharts } from "@/lib/chartIndicatorHandoff";
import type { ChartSignal } from "@/lib/chartBridge";
import { useChartSymbol } from "./chart-symbol";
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

export function ChartLink({ ticker, ticker2, exchange, isin, timeframe, conditions, triggeredAt, source, className }: ChartLinkProps) {
  const resolve = useChartSymbol();
  const [busy, setBusy] = React.useState(false);
  const legs = ticker2 ? [ticker, ticker2] : [ticker];
  const name = legs.map((t) => t.toUpperCase()).join("/");
  // Charts is a desktop page: the phone app (docs/phone-app-plan.md) leaves it out.
  if (!ticker.trim() || isPhoneApp) return null;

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
