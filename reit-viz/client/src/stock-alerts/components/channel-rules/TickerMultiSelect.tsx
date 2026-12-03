// Ported from stockalert/apps/ui/web/components/channel-rules/TickerMultiSelect.tsx by scripts/stock-alerts-port.mjs.
// Generated: edit the original (or the script), not this copy.
import * as React from "react";
import { Input } from "@/stock-alerts/components/ui/input";
import { Label } from "@/stock-alerts/components/ui/label";
import { Badge } from "@/stock-alerts/components/ui/badge";
import { Button } from "@/stock-alerts/components/ui/button";
import { SearchIcon, SparklesIcon, XIcon } from "lucide-react";
import { useStockSearch } from "@/stock-alerts/lib/hooks/useAlertHistory";

interface Props {
  value: string[];
  onChange: (tickers: string[]) => void;
}

/**
 * TickerMultiSelect lets the user build a list of tickers by searching stocks by
 * company name or symbol (results come from AlertService.SearchStocks) or by
 * pasting a comma-separated list. Selected tickers are stored uppercase.
 */
export function TickerMultiSelect({ value, onChange }: Props) {
  const [searchQuery, setSearchQuery] = React.useState("");
  const [quickAdd, setQuickAdd] = React.useState("");

  const { data: searchResults, isFetching: isSearching } = useStockSearch(searchQuery);

  const selectedSet = React.useMemo(() => new Set(value), [value]);

  const filteredResults = React.useMemo(() => {
    if (!searchResults) return [];
    return searchResults.filter((r) => !selectedSet.has(r.ticker));
  }, [searchResults, selectedSet]);

  const addTicker = (ticker: string) => {
    const t = ticker.trim().toUpperCase();
    if (t && !selectedSet.has(t)) {
      onChange([...value, t]);
    }
    setSearchQuery("");
  };

  const removeTicker = (ticker: string) => {
    onChange(value.filter((t) => t !== ticker));
  };

  const handleQuickAdd = () => {
    if (!quickAdd.trim()) return;
    const incoming = quickAdd
      .split(",")
      .map((t) => t.trim().toUpperCase())
      .filter((t) => t && !selectedSet.has(t));
    if (incoming.length === 0) {
      setQuickAdd("");
      return;
    }
    // De-dupe within the pasted batch too.
    const merged = [...value];
    for (const t of incoming) {
      if (!merged.includes(t)) merged.push(t);
    }
    onChange(merged);
    setQuickAdd("");
  };

  return (
    <div className="space-y-4">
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
                <span className="truncate text-muted-foreground">{result.name}</span>
                <span className="ml-auto text-muted-foreground">{result.exchange}</span>
              </button>
            ))}
          </div>
        )}
      </div>

      {value.length > 0 && (
        <div className="rounded-xl border bg-background/80 p-3">
          <p className="text-xs font-medium">Selected tickers ({value.length})</p>
          <div className="mt-2 flex flex-wrap gap-1.5">
            {value.map((ticker) => (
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
        <div className="flex items-center gap-2 text-sm font-medium">
          <SparklesIcon className="size-4 text-muted-foreground" />
          Quick add
        </div>
        <p className="mt-1 text-xs text-muted-foreground">
          Paste multiple tickers at once (comma-separated).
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
            type="button"
            size="sm"
            variant="secondary"
            onClick={handleQuickAdd}
            disabled={!quickAdd.trim()}
          >
            Add
          </Button>
        </div>
      </div>
    </div>
  );
}
