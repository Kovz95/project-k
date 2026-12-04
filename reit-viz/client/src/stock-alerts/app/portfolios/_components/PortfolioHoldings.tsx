// Ported from stockalert/apps/ui/web/app/portfolios/_components/PortfolioHoldings.tsx by scripts/stock-alerts-port.mjs.
// Generated: edit the original (or the script), not this copy.
import * as React from "react";
import type { Portfolio } from "../../../../../../server/stockAlerts/gen/alert/v1/alert";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/stock-alerts/components/ui/table";
import { Checkbox } from "@/stock-alerts/components/ui/checkbox";
import { Button } from "@/stock-alerts/components/ui/button";
import { useRemoveStocks } from "@/stock-alerts/lib/hooks/usePortfolios";
import { toast } from "sonner";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/stock-alerts/components/ui/card";

type PortfolioHoldingsProps = {
  portfolio: Portfolio;
};

export function PortfolioHoldings({ portfolio }: PortfolioHoldingsProps) {
  const [selected, setSelected] = React.useState<Set<string>>(new Set());
  const removeMutation = useRemoveStocks();

  // Reset selection when portfolio changes
  React.useEffect(() => {
    setSelected(new Set());
  }, [portfolio.portfolioId]);

  const toggleTicker = (ticker: string) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(ticker)) {
        next.delete(ticker);
      } else {
        next.add(ticker);
      }
      return next;
    });
  };

  const toggleAll = () => {
    if (selected.size === portfolio.tickers.length) {
      setSelected(new Set());
    } else {
      setSelected(new Set(portfolio.tickers));
    }
  };

  const handleRemove = async () => {
    if (selected.size === 0) return;
    try {
      await removeMutation.mutateAsync({
        portfolioId: portfolio.portfolioId,
        tickers: Array.from(selected),
      });
      toast.success(`Removed ${selected.size} stock(s)`);
      setSelected(new Set());
    } catch (err) {
      toast.error(`Failed to remove stocks: ${err}`);
    }
  };

  const handleExport = () => {
    const data = {
      name: portfolio.name,
      stocks: portfolio.tickers,
      exported_date: new Date().toISOString(),
    };
    const blob = new Blob([JSON.stringify(data, null, 2)], {
      type: "application/json",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `portfolio_${portfolio.name.replace(/\s+/g, "_")}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  if (portfolio.tickers.length === 0) {
    return (
      <Card className="border-dashed bg-muted/20">
        <CardContent className="flex min-h-[320px] items-center justify-center text-center">
          <div>
            <p className="text-base font-semibold">No holdings yet</p>
            <p className="mt-2 text-sm text-muted-foreground">
              Use the add panel to stage symbols or bulk-paste a list into this
              portfolio.
            </p>
          </div>
        </CardContent>
      </Card>
    );
  }

  return (
    <Card className="border-border/70 bg-card">
      <CardHeader>
        <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
          <div>
            <CardTitle>Holdings inventory</CardTitle>
            <CardDescription>
              {portfolio.tickers.length} tracked symbol
              {portfolio.tickers.length === 1 ? "" : "s"} in this workspace.
            </CardDescription>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {selected.size > 0 && (
              <Button
                size="sm"
                variant="destructive"
                onClick={handleRemove}
                disabled={removeMutation.isPending}
              >
                {removeMutation.isPending
                  ? "Removing..."
                  : `Remove ${selected.size} selected`}
              </Button>
            )}
            <Button size="sm" variant="outline" onClick={handleExport}>
              Export JSON
            </Button>
          </div>
        </div>
      </CardHeader>
      <CardContent>
        <div className="max-h-[520px] overflow-auto rounded-xl border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="w-10">
                  <Checkbox
                    checked={
                      selected.size === portfolio.tickers.length &&
                      portfolio.tickers.length > 0
                    }
                    onCheckedChange={toggleAll}
                    aria-label="Select all"
                  />
                </TableHead>
                <TableHead>Symbol</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {portfolio.tickers.map((ticker) => (
                <TableRow key={ticker}>
                  <TableCell>
                    <Checkbox
                      checked={selected.has(ticker)}
                      onCheckedChange={() => toggleTicker(ticker)}
                      aria-label={`Select ${ticker}`}
                    />
                  </TableCell>
                  <TableCell className="font-mono font-medium">{ticker}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      </CardContent>
    </Card>
  );
}
