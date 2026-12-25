// Ported from stockalert/apps/ui/web/app/scanner/_components/ScannerFilters.tsx (the Next UI, deleted in P8 Step 5).
import * as React from "react";
import { useAtomValue, useSetAtom } from "jotai";
import { Label } from "@/stock-alerts/components/ui/label";
import { ListPicker, ListPickedNote } from "@/stock-alerts/viz/lists/ListPicker";
import type { PickedList } from "@/stock-alerts/viz/lists/lists-model";
import { StockDatabaseFilters } from "@/stock-alerts/app/database/stock/_components";
import type { FullStockMetadataRow } from "@/stock-alerts/actions/stock-database-actions";
import {
  scannerFiltersAtom,
  scannerPortfolioIdAtom,
  scannerPairModeAtom,
} from "@/stock-alerts/lib/store/scanner";

export type PortfolioPairOption = { ticker1: string; ticker2: string };

/** A list (plan L4: viz's lists and the Book, in place of the portfolios), its members and pairs as alert symbols. */
export type PortfolioOption = PickedList & {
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
        <Label className="text-xs">List</Label>
        <ListPicker
          value={portfolioId === "All" ? "" : portfolioId}
          onPick={(id) => setPortfolioId(id || "All")}
          lists={portfolioOptions}
          allLabel="All"
          testId="scanner-list"
        />
        <ListPickedNote list={selectedPortfolio} />
      </div>
      <p className="text-xs text-muted-foreground">
        Symbols matching filters: {filteredCount.toLocaleString()}
      </p>
      {ignoredPairCount > 0 && (
        <p className="rounded-md border border-amber-500/40 bg-amber-500/10 px-2 py-1.5 text-[11px] text-amber-600 dark:text-amber-400">
          This list has {ignoredPairCount} ratio{" "}
          {ignoredPairCount === 1 ? "pair" : "pairs"} that the scanner does not
          evaluate here — it scans single symbols only, so only the list&apos;s
          names are included (pick &quot;Pairs in a list&quot; to scan its pairs).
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
