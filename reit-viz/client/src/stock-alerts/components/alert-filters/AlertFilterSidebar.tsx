// Ported from stockalert/apps/ui/web/components/alert-filters/AlertFilterSidebar.tsx by scripts/stock-alerts-port.mjs.
// Generated: edit the original (or the script), not this copy.
import * as React from "react";
import { Button } from "@/stock-alerts/components/ui/button";
import { Input } from "@/stock-alerts/components/ui/input";
import { Label } from "@/stock-alerts/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/stock-alerts/components/ui/select";
import { Badge } from "@/stock-alerts/components/ui/badge";
import { XIcon } from "lucide-react";
import {
  type AlertFiltersState,
  defaultAlertFilters,
  countActiveFilters,
  TIMEFRAME_OPTIONS,
  TRIGGERED_FILTER_OPTIONS,
} from "@/stock-alerts/lib/alert-filters";
import { MarketDataFilters } from "@/stock-alerts/components/market-data-filters";
import { useFullStockMetadata } from "@/stock-alerts/lib/hooks/useStockDatabase";
import { usePortfoliosList } from "@/stock-alerts/lib/hooks/usePortfolios";
import { ConditionFilter } from "@/stock-alerts/components/alert-filters/ConditionFilter";

const PORTFOLIO_ALL = "__all__";

export function AlertFilterSidebar({
  filters,
  onChange,
}: {
  filters: AlertFiltersState;
  onChange: (next: AlertFiltersState) => void;
}) {
  const { data: stockData = [] } = useFullStockMetadata();
  const { data: portfolios = [], isLoading: portfoliosLoading } =
    usePortfoliosList();

  const update = (patch: Partial<AlertFiltersState>) =>
    onChange({ ...filters, ...patch });
  const clearAll = () => onChange({ ...defaultAlertFilters });

  const activeCount = countActiveFilters(filters);
  const selectedPortfolio = portfolios.find(
    (p) => p.portfolioId === filters.portfolioId
  );

  return (
    <div className="space-y-4 rounded-lg border bg-card p-4 text-sm">
      <div className="flex items-center justify-between">
        <h3 className="font-semibold">
          Filters
          {activeCount > 0 && (
            <Badge variant="secondary" className="ml-2 text-xs">
              {activeCount}
            </Badge>
          )}
        </h3>
        <Button
          variant="ghost"
          size="sm"
          onClick={clearAll}
          disabled={activeCount === 0}
        >
          <XIcon className="size-4" /> Clear
        </Button>
      </div>

      {/* Portfolio */}
      <div className="space-y-1">
        <Label className="text-xs">Portfolio</Label>
        <Select
          value={filters.portfolioId || PORTFOLIO_ALL}
          onValueChange={(v) =>
            update({ portfolioId: v === PORTFOLIO_ALL ? "" : v })
          }
        >
          <SelectTrigger className="h-8 w-full text-xs">
            <SelectValue
              placeholder={
                portfoliosLoading ? "Loading..." : "All portfolios"
              }
            />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={PORTFOLIO_ALL}>All portfolios</SelectItem>
            {portfolios.map((p) => (
              <SelectItem key={p.portfolioId} value={p.portfolioId}>
                {p.name} ({p.tickers.length})
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {selectedPortfolio && (
          <p className="text-xs text-muted-foreground">
            Limiting to {selectedPortfolio.tickers.length} holding(s) in{" "}
            {selectedPortfolio.name}.
          </p>
        )}
      </div>

      {/* Text search */}
      <div className="space-y-1">
        <Label className="text-xs">Search ticker / company</Label>
        <Input
          className="h-8 text-xs"
          placeholder="e.g. AAPL or Apple"
          value={filters.searchText}
          onChange={(e) => update({ searchText: e.target.value })}
        />
      </div>

      <div className="space-y-1">
        <Label className="text-xs">Alert name</Label>
        <Input
          className="h-8 text-xs"
          placeholder="Search by alert name"
          value={filters.nameSearch}
          onChange={(e) => update({ nameSearch: e.target.value })}
        />
      </div>

      {/* Condition: pick an indicator, then a condition within it (or search) */}
      <ConditionFilter
        conditionType={filters.conditionType}
        conditionSearch={filters.conditionSearch}
        onChange={(patch) => update(patch)}
      />

      <div className="space-y-1">
        <Label className="text-xs">Timeframe</Label>
        <Select
          value={filters.timeframes.length ? filters.timeframes[0] : "__all__"}
          onValueChange={(v) =>
            update({ timeframes: v === "__all__" ? [] : [v] })
          }
        >
          <SelectTrigger className="h-8 w-full text-xs">
            <SelectValue placeholder="All timeframes" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="__all__">All timeframes</SelectItem>
            {TIMEFRAME_OPTIONS.map((opt) => (
              <SelectItem key={opt.value} value={opt.value}>
                {opt.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      <div className="space-y-1">
        <Label className="text-xs">Last triggered</Label>
        <Select
          value={filters.triggeredFilter}
          onValueChange={(v) => update({ triggeredFilter: v })}
        >
          <SelectTrigger className="h-8 w-full text-xs">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {TRIGGERED_FILTER_OPTIONS.map((o) => (
              <SelectItem key={o} value={o}>
                {o === "All"
                  ? "All"
                  : o === "Never"
                    ? "Never triggered"
                    : `Triggered ${o.toLowerCase()}`}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      {/* Market data filters — shared with the Scanner & Stock Database pages */}
      <div className="border-t pt-3 mt-3">
        <Label className="text-xs font-medium text-muted-foreground">
          Market data filters
        </Label>
      </div>

      <MarketDataFilters
        data={stockData}
        filters={filters}
        onFiltersChange={onChange}
      />
    </div>
  );
}
