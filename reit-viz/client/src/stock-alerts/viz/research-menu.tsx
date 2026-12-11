// An Inbox card's way into viz's Setups: "what happened the other times this
// stock looked like this?" Two pages answer it from the price history, whatever
// the alert's own conditions: Similar Setups and Analogs.

import * as React from "react";
import { FlaskConical } from "lucide-react";
import { toast } from "sonner";
import { isPhoneApp } from "@/lib/phoneApp";
import { Button } from "@/stock-alerts/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/stock-alerts/components/ui/dropdown-menu";
import { tfOfAlert } from "./condition-bridge";
import { useChartSymbol } from "./chart-symbol";
import { sendToMainWindow } from "./main-window";
import { openSetup, setupOpensElsewhere, type SetupHandoff, type SubjectHandoff } from "./setup-handoff";

const PAGES: { page: "similar-setups" | "analogs"; label: string; about: string }[] = [
  { page: "similar-setups", label: "Similar Setups", about: "Past stretches of its chart that looked like this one, and what followed" },
  { page: "analogs", label: "Analogs", about: "Past days with the same indicator readings, and what followed" },
];

export function ResearchMenu({ ticker, ticker2, exchange, isin, timeframe }: { ticker: string; ticker2?: string; exchange?: string; isin?: string; timeframe?: string }) {
  const resolve = useChartSymbol();
  const [busy, setBusy] = React.useState(false);
  // Setups is a desktop page.
  if (!ticker.trim() || isPhoneApp) return null;

  const open = async (page: "similar-setups" | "analogs") => {
    setBusy(true);
    try {
      const first = await resolve(ticker, isin, exchange);
      const second = ticker2 ? await resolve(ticker2) : null;
      const bad = [first, second].find((r): r is { error: string } => !!r && "error" in r);
      if (bad) {
        toast.error(`Can't open ${ticker} on Setups`, { description: bad.error });
        return;
      }
      const tf = tfOfAlert(timeframe);
      const freq: SubjectHandoff["freq"] = tf === "W" ? "weekly" : tf === "M" ? "monthly" : "daily";
      const symbol = [first, second].flatMap((r) => (r && "symbol" in r ? [r.symbol] : [])).join("/");
      const handoff: SetupHandoff = { page, config: { symbol, freq } };
      if (setupOpensElsewhere) sendToMainWindow({ type: "stock-alerts:setup", handoff });
      else openSetup(handoff);
    } finally {
      setBusy(false);
    }
  };

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button size="icon-sm" variant="ghost" disabled={busy} aria-label="What followed before?" title="What followed the other times this stock looked like this?" data-testid="sa-research-menu" data-viz-only>
          <FlaskConical />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-72">
        {PAGES.map((p) => (
          <DropdownMenuItem key={p.page} onSelect={() => void open(p.page)} className="flex-col items-start gap-0.5 whitespace-normal" data-testid={`sa-research-${p.page}`}>
            <span className="font-medium">{p.label}</span>
            <span className="text-xs text-muted-foreground">{p.about}</span>
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
