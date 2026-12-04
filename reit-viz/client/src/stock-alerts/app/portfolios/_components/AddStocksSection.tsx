// Ported from stockalert/apps/ui/web/app/portfolios/_components/AddStocksSection.tsx by scripts/stock-alerts-port.mjs.
// Generated: edit the original (or the script), not this copy.
import * as React from "react";
import type { Portfolio } from "../../../../../../server/stockAlerts/gen/alert/v1/alert";
import { Button } from "@/stock-alerts/components/ui/button";
import { Input } from "@/stock-alerts/components/ui/input";
import { Label } from "@/stock-alerts/components/ui/label";
import { useStockSearch } from "@/stock-alerts/lib/hooks/useAlertHistory";
import { useAddStocks } from "@/stock-alerts/lib/hooks/usePortfolios";
import { toast } from "sonner";
import { Badge } from "@/stock-alerts/components/ui/badge";
import {
  PlusIcon,
  SearchIcon,
  SparklesIcon,
  XIcon,
} from "lucide-react";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/stock-alerts/components/ui/card";

type AddStocksSectionProps = {
  portfolio: Portfolio;
};

export function AddStocksSection({ portfolio }: AddStocksSectionProps) {
  const [searchQuery, setSearchQuery] = React.useState("");
  const [selectedTickers, setSelectedTickers] = React.useState<string[]>([]);
  const [quickAdd, setQuickAdd] = React.useState("");

  const { data: searchResults, isFetching: isSearching } = useStockSearch(searchQuery);
  const addMutation = useAddStocks();

  const existingSet = React.useMemo(
    () => new Set(portfolio.tickers),
    [portfolio.tickers]
  );

  const filteredResults = React.useMemo(() => {
    if (!searchResults) return [];
    return searchResults.filter(
      (r) => !existingSet.has(r.ticker) && !selectedTickers.includes(r.ticker)
    );
  }, [searchResults, existingSet, selectedTickers]);

  const addTicker = (ticker: string) => {
    if (!selectedTickers.includes(ticker) && !existingSet.has(ticker)) {
      setSelectedTickers((prev) => [...prev, ticker]);
    }
    setSearchQuery("");
  };

  const removeTicker = (ticker: string) => {
    setSelectedTickers((prev) => prev.filter((t) => t !== ticker));
  };

  const handleAddToPortfolio = async () => {
    if (selectedTickers.length === 0) return;
    try {
      await addMutation.mutateAsync({
        portfolioId: portfolio.portfolioId,
        tickers: selectedTickers,
      });
      toast.success(`Added ${selectedTickers.length} stock(s)`);
      setSelectedTickers([]);
    } catch (err) {
      toast.error(`Failed to add stocks: ${err}`);
    }
  };

  const handleQuickAdd = async () => {
    if (!quickAdd.trim()) return;
    const tickers = quickAdd
      .split(",")
      .map((t) => t.trim().toUpperCase())
      .filter((t) => t && !existingSet.has(t));

    if (tickers.length === 0) {
      toast.warning("All symbols are already in this portfolio or invalid");
      return;
    }

    try {
      await addMutation.mutateAsync({
        portfolioId: portfolio.portfolioId,
        tickers,
      });
      toast.success(`Added ${tickers.length} stock(s)`);
      setQuickAdd("");
    } catch (err) {
      toast.error(`Failed to add stocks: ${err}`);
    }
  };

  return (
    <Card className="border-border/70 bg-gradient-to-b from-card via-card to-muted/20">
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <PlusIcon className="size-4 text-muted-foreground" />
          Add holdings
        </CardTitle>
        <CardDescription>
          Search for symbols or paste a comma-separated list to bulk-load a
          portfolio quickly.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-5">
        <div className="space-y-2">
          <Label className="text-xs">Search stocks</Label>
          <div className="relative">
            <SearchIcon className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              placeholder="Search by ticker or company name"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="pl-9"
            />
          </div>
          {searchQuery.length >= 2 && isSearching && filteredResults.length === 0 && (
            <p className="text-muted-foreground px-1 text-xs">Searching…</p>
          )}
          {searchQuery.length >= 2 && !isSearching && filteredResults.length === 0 && (
            <p className="text-muted-foreground px-1 text-xs">No matching stocks.</p>
          )}
          {filteredResults.length > 0 && searchQuery.length >= 2 && (
            <div className="max-h-56 overflow-auto rounded-xl border bg-background/80">
              {filteredResults.slice(0, 20).map((result) => (
                <button
                  key={result.ticker}
                  type="button"
                  className="flex w-full items-center gap-2 px-3 py-2 text-left text-xs transition-colors hover:bg-accent/50"
                  onClick={() => addTicker(result.ticker)}
                >
                  <span className="font-mono font-semibold">{result.ticker}</span>
                  <span className="truncate text-muted-foreground">
                    {result.name}
                  </span>
                  <span className="ml-auto text-muted-foreground">
                    {result.exchange}
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>

        {selectedTickers.length > 0 && (
          <div className="rounded-xl border bg-background/80 p-3">
            <div className="flex items-center justify-between gap-3">
              <div>
                <p className="font-medium">Staged for add</p>
                <p className="text-muted-foreground">
                  Review the symbols below before adding them to the portfolio.
                </p>
              </div>
              <Button
                size="sm"
                onClick={handleAddToPortfolio}
                disabled={addMutation.isPending}
              >
                {addMutation.isPending
                  ? "Adding..."
                  : `Add ${selectedTickers.length} stock(s)`}
              </Button>
            </div>
            <div className="mt-3 flex flex-wrap gap-1.5">
              {selectedTickers.map((ticker) => (
                <Badge key={ticker} variant="secondary" className="gap-1 pr-1">
                  {ticker}
                  <button
                    type="button"
                    onClick={() => removeTicker(ticker)}
                    className="ml-0.5 rounded-full p-0.5 hover:bg-foreground/10"
                    aria-label={`Remove ${ticker}`}
                  >
                    <XIcon className="size-3" />
                  </button>
                </Badge>
              ))}
            </div>
          </div>
        )}

        <div className="rounded-xl border bg-background/80 p-3">
          <div className="flex items-center gap-2 font-medium">
            <SparklesIcon className="size-4 text-muted-foreground" />
            Quick add
          </div>
          <p className="mt-1 text-muted-foreground">
            Paste multiple tickers at once. Existing holdings are skipped
            automatically.
          </p>
          <div className="mt-3 flex gap-2">
            <Input
              placeholder="AAPL, MSFT, GOOGL"
              value={quickAdd}
              onChange={(e) => setQuickAdd(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  handleQuickAdd();
                }
              }}
            />
            <Button
              size="sm"
              variant="secondary"
              onClick={handleQuickAdd}
              disabled={!quickAdd.trim() || addMutation.isPending}
            >
              Add
            </Button>
          </div>
        </div>
      </CardContent>
    </Card>
  );
}
