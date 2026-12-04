// Ported from stockalert/apps/ui/web/app/portfolios/_components/PortfolioList.tsx by scripts/stock-alerts-port.mjs.
// Generated: edit the original (or the script), not this copy.
import type { Portfolio } from "../../../../../../server/stockAlerts/gen/alert/v1/alert";
import { Badge } from "@/stock-alerts/components/ui/badge";
import { cn } from "@/lib/utils";
import { BellOffIcon, BellRingIcon, Link2OffIcon, Link2Icon } from "lucide-react";

type PortfolioListProps = {
  portfolios: Portfolio[];
  selectedId: string | null;
  onSelect: (id: string) => void;
};

export function PortfolioList({
  portfolios,
  selectedId,
  onSelect,
}: PortfolioListProps) {
  if (portfolios.length === 0) {
    return (
      <div className="rounded-lg border border-dashed p-4 text-sm text-muted-foreground">
        No matching portfolios. Create one or adjust the search.
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-2">
      {portfolios.map((p) => (
        <button
          key={p.portfolioId}
          type="button"
          className={cn(
            "w-full rounded-xl border px-4 py-3 text-left transition-all",
            "hover:border-foreground/20 hover:bg-accent/40",
            selectedId === p.portfolioId
              ? "border-primary bg-primary/10 shadow"
              : "border-border/70 bg-background/70"
          )}
          onClick={() => onSelect(p.portfolioId)}
          aria-pressed={selectedId === p.portfolioId}
        >
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <p className="truncate text-sm font-semibold">{p.name}</p>
              <div className="mt-2 flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
                <span>{p.tickers.length} stocks</span>
                <span>{p.pairs.length} pairs</span>
              </div>
            </div>
            <Badge variant={p.enabled ? "default" : "secondary"}>
              {p.enabled ? "Active" : "Disabled"}
            </Badge>
          </div>
          <div className="mt-3 flex flex-wrap gap-2">
            <span
              className={cn(
                "inline-flex items-center gap-1 rounded-full px-2 py-1 text-[11px]",
                p.enabled
                  ? "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                  : "bg-muted text-muted-foreground"
              )}
            >
              {p.enabled ? (
                <BellRingIcon className="size-3" />
              ) : (
                <BellOffIcon className="size-3" />
              )}
              {p.enabled ? "Routing on" : "Routing off"}
            </span>
            <span
              className={cn(
                "inline-flex items-center gap-1 rounded-full px-2 py-1 text-[11px]",
                p.discordWebhook
                  ? "bg-sky-500/10 text-sky-700 dark:text-sky-300"
                  : "bg-amber-500/10 text-amber-700 dark:text-amber-300"
              )}
            >
              {p.discordWebhook ? (
                <Link2Icon className="size-3" />
              ) : (
                <Link2OffIcon className="size-3" />
              )}
              {p.discordWebhook ? "Webhook set" : "Missing webhook"}
            </span>
          </div>
        </button>
      ))}
    </div>
  );
}
