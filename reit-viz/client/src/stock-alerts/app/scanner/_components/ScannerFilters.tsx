// Ported from stockalert/apps/ui/web/app/scanner/_components/ScannerFilters.tsx by scripts/stock-alerts-port.mjs.
// Generated: edit the original (or the script), not this copy.
import * as React from "react";
import { useAtomValue, useSetAtom } from "jotai";
import { Label } from "@/stock-alerts/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/stock-alerts/components/ui/select";
import { StockDatabaseFilters } from "@/stock-alerts/app/database/stock/_components";
import type { FullStockMetadataRow } from "@/stock-alerts/actions/stock-database-actions";
import {
  scannerFiltersAtom,
  scannerPortfolioIdAtom,
  scannerPairModeAtom,
} from "@/stock-alerts/lib/store/scanner";

export type PortfolioPairOption = { ticker1: string; ticker2: string };

export type PortfolioOption = {
  portfolioId: string;
  name: string;
  tickers: string[];
  pairs: PortfolioPairOption[];
  pairCount: number;
};

type ScannerFiltersProps = {
  metadata: FullStockMetadataRow[];
  portfolioOptions: PortfolioOption[];
  filteredCount: number;
};

function ScannerFiltersComponent({
  metadata,
  portfolioOptions,
  filteredCount,
}: ScannerFiltersProps) {
  const filters = useAtomValue(scannerFiltersAtom);
  const setFilters = useSetAtom(scannerFiltersAtom);
  const portfolioId = useAtomValue(scannerPortfolioIdAtom);
  const setPortfolioId = useSetAtom(scannerPortfolioIdAtom);
  const pairMode = useAtomValue(scannerPairModeAtom);

  const selectedPortfolio =
    portfolioId === "All"
      ? undefined
      : portfolioOptions.find((p) => p.portfolioId === portfolioId);
  // Only warn about ignored pairs in single-symbol mode; in pair mode the pairs
  // are exactly what's scanned.
  const ignoredPairCount = pairMode ? 0 : selectedPortfolio?.pairCount ?? 0;

  return (
    <div className="space-y-4">
      <div className="space-y-2">
        <Label className="text-xs">Portfolio</Label>
        <Select value={portfolioId} onValueChange={setPortfolioId}>
          <SelectTrigger className="h-8 text-xs">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="All">All</SelectItem>
            {portfolioOptions.map((p) => (
              <SelectItem key={p.portfolioId} value={p.portfolioId}>
                {p.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <p className="text-xs text-muted-foreground">
        Symbols matching filters: {filteredCount.toLocaleString()}
      </p>
      {ignoredPairCount > 0 && (
        <p className="rounded-md border border-amber-500/40 bg-amber-500/10 px-2 py-1.5 text-[11px] text-amber-600 dark:text-amber-400">
          This portfolio has {ignoredPairCount} ratio{" "}
          {ignoredPairCount === 1 ? "pair" : "pairs"} that the scanner does not
          evaluate — it scans single symbols only, so only the portfolio&apos;s
          individual holdings are included.
        </p>
      )}
      <StockDatabaseFilters
        data={metadata}
        filters={filters}
        onFiltersChange={setFilters}
      />
    </div>
  );
}

export const ScannerFilters = React.memo(ScannerFiltersComponent);
