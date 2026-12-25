// Ported from stockalert/apps/ui/web/components/alert-filters/AlertFilterSidebar.tsx (the Next UI, deleted in P8 Step 5).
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
  PAUSED_FILTER_OPTIONS,
  pausedFilterWord,
} from "@/stock-alerts/lib/alert-filters";
import { MarketDataFilters } from "@/stock-alerts/components/market-data-filters";
import { useFullStockMetadata } from "@/stock-alerts/lib/hooks/useStockDatabase";
// viz's lists and the Book in place of the portfolios (plan L4), as alert symbols.
import { useListPortfolios } from "@/stock-alerts/viz/lists/lists-api";
import { ListPicker, ListPickedNote } from "@/stock-alerts/viz/lists/ListPicker";
import { ConditionFilter } from "@/stock-alerts/components/alert-filters/ConditionFilter";

export function AlertFilterSidebar({
  filters,
  onChange,
}: {
  filters: AlertFiltersState;
  onChange: (next: AlertFiltersState) => void;
}) {
  const { data: stockData = [] } = useFullStockMetadata();
  const { data: portfolios, isLoading: portfoliosLoading } = useListPortfolios();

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

      {/* List */}
      <div className="space-y-1">
        <Label className="text-xs">List</Label>
        <ListPicker
          value={filters.portfolioId}
          onPick={(id) => update({ portfolioId: id })}
          lists={portfolios}
          loading={portfoliosLoading}
          allLabel="All lists"
          testId="alert-filter-list"
        />
        <ListPickedNote list={selectedPortfolio} />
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

      <div className="space-y-1">
        <Label className="text-xs">State</Label>
        <Select
          value={pausedFilterWord(filters.pausedFilter) ? filters.pausedFilter! : "All"}
          onValueChange={(v) => update({ pausedFilter: v })}
        >
          <SelectTrigger className="h-8 w-full text-xs" data-testid="alert-state-filter">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {PAUSED_FILTER_OPTIONS.map((o) => (
              <SelectItem key={o} value={o}>
                {o === "All" ? "All" : o === "Running" ? "Running (checked)" : "Paused"}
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
