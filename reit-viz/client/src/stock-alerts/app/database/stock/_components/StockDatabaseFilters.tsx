// Ported from stockalert/apps/ui/web/app/database/stock/_components/StockDatabaseFilters.tsx by scripts/stock-alerts-port.mjs.
// Generated: edit the original (or the script), not this copy.
import { Button } from "@/stock-alerts/components/ui/button";
import { MarketDataFilters } from "@/stock-alerts/components/market-data-filters";
import type { FullStockMetadataRow } from "@/stock-alerts/actions/stock-database-actions";
import { defaultStockDatabaseFilters, type StockDatabaseFiltersState } from "@/stock-alerts/app/database/stock/_components/types";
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
