"use client";

import { Button } from "@/components/ui/button";
import { MarketDataFilters } from "@/components/market-data-filters";
import type { FullStockMetadataRow } from "@/actions/stock-database-actions";
import { defaultStockDatabaseFilters, type StockDatabaseFiltersState } from "./types";
import { Trash2Icon } from "lucide-react";

type StockDatabaseFiltersProps = {
  data: FullStockMetadataRow[];
  filters: StockDatabaseFiltersState;
  onFiltersChange: (f: StockDatabaseFiltersState) => void;
};

export function StockDatabaseFilters({
  data,
  filters,
  onFiltersChange,
}: StockDatabaseFiltersProps) {
  return (
    <div className="space-y-4 rounded-lg border bg-card p-4 text-sm">
      <div className="flex items-center justify-between">
        <h3 className="font-semibold">Filters</h3>
        <Button
          variant="ghost"
          size="sm"
          onClick={() => onFiltersChange({ ...defaultStockDatabaseFilters })}
        >
          <Trash2Icon className="size-4" /> Clear
        </Button>
      </div>

      <MarketDataFilters data={data} filters={filters} onFiltersChange={onFiltersChange} />
    </div>
  );
}
