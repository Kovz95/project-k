// Ported from stockalert/apps/ui/web/app/portfolios/_components/PortfolioPairsSection.tsx by scripts/stock-alerts-port.mjs.
// Generated: edit the original (or the script), not this copy.
import * as React from "react";
import type { Portfolio } from "../../../../../../server/stockAlerts/gen/alert/v1/alert";
import { toast } from "sonner";
import { Button } from "@/stock-alerts/components/ui/button";
import { Checkbox } from "@/stock-alerts/components/ui/checkbox";
import { Label } from "@/stock-alerts/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/stock-alerts/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/stock-alerts/components/ui/table";
import { Badge } from "@/stock-alerts/components/ui/badge";
import { useAddPair, useRemovePair } from "@/stock-alerts/lib/hooks/usePortfolios";

type PortfolioPairsSectionProps = {
  portfolio: Portfolio;
};

export function PortfolioPairsSection({
  portfolio,
}: PortfolioPairsSectionProps) {
  const [ticker1, setTicker1] = React.useState("");
  const [ticker2, setTicker2] = React.useState("");
  const [selectedPairs, setSelectedPairs] = React.useState<Set<string>>(new Set());
  const addPairMutation = useAddPair();
  const removePairMutation = useRemovePair();

  React.useEffect(() => {
    setTicker1("");
    setTicker2("");
    setSelectedPairs(new Set());
  }, [portfolio.portfolioId]);

  const holdings = React.useMemo(() => [...portfolio.tickers].sort(), [portfolio.tickers]);

  const canCreatePair =
    holdings.length >= 2 &&
    ticker1.trim().length > 0 &&
    ticker2.trim().length > 0 &&
    ticker1 !== ticker2;

  const togglePairSelection = (pairKey: string) => {
    setSelectedPairs((prev) => {
      const next = new Set(prev);
      if (next.has(pairKey)) {
        next.delete(pairKey);
      } else {
        next.add(pairKey);
      }
      return next;
    });
  };

  const toggleAll = () => {
    if (selectedPairs.size === portfolio.pairs.length) {
      setSelectedPairs(new Set());
      return;
    }
    setSelectedPairs(
      new Set(portfolio.pairs.map((pair) => `${pair.ticker1}/${pair.ticker2}`))
    );
  };

  const handleCreatePair = async () => {
    if (!canCreatePair) return;
    try {
      await addPairMutation.mutateAsync({
        portfolioId: portfolio.portfolioId,
        ticker1,
        ticker2,
      });
      toast.success(`Saved pair ${ticker1}/${ticker2}`);
      setTicker1("");
      setTicker2("");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to save pair.");
    }
  };

  const handleRemoveSelected = async () => {
    if (selectedPairs.size === 0) return;

    try {
      await Promise.all(
        Array.from(selectedPairs).map((pairKey) => {
          const [left, right] = pairKey.split("/");
          return removePairMutation.mutateAsync({
            portfolioId: portfolio.portfolioId,
            ticker1: left,
            ticker2: right,
          });
        })
      );
      toast.success(`Removed ${selectedPairs.size} pair(s)`);
      setSelectedPairs(new Set());
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : "Failed to remove selected pairs."
      );
    }
  };

  const secondLegOptions = holdings.filter((ticker) => ticker !== ticker1);

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <div>
          <h3 className="font-semibold text-sm">
            Saved Pairs ({portfolio.pairs.length})
          </h3>
          <p className="text-xs text-muted-foreground">
            Save reusable pairs from this portfolio&apos;s holdings.
          </p>
        </div>
        {selectedPairs.size > 0 && (
          <Button
            size="sm"
            variant="destructive"
            onClick={handleRemoveSelected}
            disabled={removePairMutation.isPending}
          >
            {removePairMutation.isPending
              ? "Removing..."
              : `Remove ${selectedPairs.size} selected`}
          </Button>
        )}
      </div>

      <div className="rounded-lg border bg-muted/10 p-4 space-y-3">
        {holdings.length < 2 ? (
          <p className="text-sm text-muted-foreground">
            Add at least two holdings before creating a pair.
          </p>
        ) : (
          <>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-2">
                <Label className="text-xs">First leg</Label>
                <Select value={ticker1} onValueChange={setTicker1}>
                  <SelectTrigger className="w-full h-8">
                    <SelectValue placeholder="Select first ticker" />
                  </SelectTrigger>
                  <SelectContent>
                    {holdings.map((ticker) => (
                      <SelectItem key={ticker} value={ticker}>
                        {ticker}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-2">
                <Label className="text-xs">Second leg</Label>
                <Select
                  value={ticker2}
                  onValueChange={setTicker2}
                  disabled={ticker1.length === 0}
                >
                  <SelectTrigger className="w-full h-8">
                    <SelectValue placeholder="Select second ticker" />
                  </SelectTrigger>
                  <SelectContent>
                    {secondLegOptions.map((ticker) => (
                      <SelectItem key={ticker} value={ticker}>
                        {ticker}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>

            <div className="flex items-center justify-between gap-3">
              <div className="text-xs text-muted-foreground">
                Reverse duplicates are treated as the same pair.
              </div>
              <Button
                size="sm"
                onClick={handleCreatePair}
                disabled={!canCreatePair || addPairMutation.isPending}
              >
                {addPairMutation.isPending ? "Saving..." : "Save Pair"}
              </Button>
            </div>
          </>
        )}
      </div>

      {portfolio.pairs.length === 0 ? (
        <div className="rounded-lg border border-dashed p-8 text-center">
          <p className="text-muted-foreground text-sm">
            No saved pairs yet.
          </p>
        </div>
      ) : (
        <div className="rounded-lg border max-h-[360px] overflow-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="w-10">
                  <Checkbox
                    checked={
                      selectedPairs.size === portfolio.pairs.length &&
                      portfolio.pairs.length > 0
                    }
                    onCheckedChange={toggleAll}
                    aria-label="Select all pairs"
                  />
                </TableHead>
                <TableHead>Pair</TableHead>
                <TableHead>Created</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {portfolio.pairs.map((pair) => {
                const pairKey = `${pair.ticker1}/${pair.ticker2}`;
                return (
                  <TableRow key={pairKey}>
                    <TableCell>
                      <Checkbox
                        checked={selectedPairs.has(pairKey)}
                        onCheckedChange={() => togglePairSelection(pairKey)}
                        aria-label={`Select ${pairKey}`}
                      />
                    </TableCell>
                    <TableCell>
                      <Badge variant="secondary" className="font-mono">
                        {pairKey}
                      </Badge>
                    </TableCell>
                    <TableCell className="text-muted-foreground">
                      {pair.createdDate ? pair.createdDate.slice(0, 10) : "-"}
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </div>
      )}
    </div>
  );
}
