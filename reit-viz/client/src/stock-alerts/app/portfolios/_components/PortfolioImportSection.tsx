// Ported from stockalert/apps/ui/web/app/portfolios/_components/PortfolioImportSection.tsx by scripts/stock-alerts-port.mjs.
// Generated: edit the original (or the script), not this copy.
import * as React from "react";
import type { Portfolio } from "../../../../../../server/stockAlerts/gen/alert/v1/alert";
import type {
  ImportPortfolioCsvResult,
  PortfolioCsvImportMode,
} from "@/stock-alerts/actions/portfolio-actions";
import { useImportPortfolioCsv } from "@/stock-alerts/lib/hooks/usePortfolios";
import { toast } from "sonner";
import { Button } from "@/stock-alerts/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/stock-alerts/components/ui/card";
import { Input } from "@/stock-alerts/components/ui/input";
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
import { UploadIcon } from "lucide-react";

type PortfolioImportSectionProps = {
  portfolio: Portfolio;
};

const TEMPLATE_TEXT: Record<PortfolioCsvImportMode, string> = {
  holdings: "symbol\nAAPL\nMSFT\nGOOGL",
  pairs: "ticker1,ticker2\nAAPL,MSFT\nNVDA,AMD\nSHOP,AMZN",
};

function buildSuccessMessage(
  mode: PortfolioCsvImportMode,
  result: ImportPortfolioCsvResult
): string {
  if (mode === "holdings") {
    const parts = [`${result.summary.holdingsAdded} holdings added`];
    if (result.summary.duplicateHoldingsSkipped > 0) {
      parts.push(`${result.summary.duplicateHoldingsSkipped} duplicates skipped`);
    }
    if (result.summary.invalidRows > 0) {
      parts.push(`${result.summary.invalidRows} rows rejected`);
    }
    return `Imported portfolio CSV: ${parts.join(", ")}.`;
  }

  const parts = [`${result.summary.pairsAdded} pairs added`];
  if (result.summary.autoAddedHoldings > 0) {
    parts.push(`${result.summary.autoAddedHoldings} holdings auto-added`);
  }
  if (result.summary.duplicatePairsSkipped > 0) {
    parts.push(`${result.summary.duplicatePairsSkipped} duplicates skipped`);
  }
  if (result.summary.invalidRows > 0) {
    parts.push(`${result.summary.invalidRows} rows rejected`);
  }
  return `Imported portfolio CSV: ${parts.join(", ")}.`;
}

export function PortfolioImportSection({
  portfolio,
}: PortfolioImportSectionProps) {
  const [mode, setMode] = React.useState<PortfolioCsvImportMode>("holdings");
  const [file, setFile] = React.useState<File | null>(null);
  const [result, setResult] = React.useState<ImportPortfolioCsvResult | null>(null);
  const inputRef = React.useRef<HTMLInputElement | null>(null);
  const importMutation = useImportPortfolioCsv();

  React.useEffect(() => {
    setMode("holdings");
    setFile(null);
    setResult(null);
    if (inputRef.current) {
      inputRef.current.value = "";
    }
  }, [portfolio.portfolioId]);

  const handleImport = async () => {
    if (!file) {
      toast.error("Choose a CSV file before importing.");
      return;
    }

    try {
      const nextResult = await importMutation.mutateAsync({
        portfolioId: portfolio.portfolioId,
        mode,
        file,
      });
      setResult(nextResult);
      toast.success(buildSuccessMessage(mode, nextResult));
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Failed to import portfolio CSV.");
    }
  };

  return (
    <div className="grid gap-6 xl:grid-cols-[minmax(0,420px)_minmax(0,1fr)]">
      <Card className="border-border/70 bg-gradient-to-b from-card via-card to-muted/20">
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <UploadIcon className="size-4 text-muted-foreground" />
            Import CSV
          </CardTitle>
          <CardDescription>
            Upload a holdings or pairs CSV into this existing portfolio. Imports run
            synchronously and skip duplicates automatically.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-5">
          <div className="space-y-2">
            <Label htmlFor="portfolio-import-mode" className="text-xs">
              Import mode
            </Label>
            <Select
              value={mode}
              onValueChange={(value: PortfolioCsvImportMode) => {
                setMode(value);
                setResult(null);
              }}
            >
              <SelectTrigger id="portfolio-import-mode">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="holdings">Holdings CSV</SelectItem>
                <SelectItem value="pairs">Pairs CSV</SelectItem>
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-2">
            <Label htmlFor="portfolio-import-file" className="text-xs">
              CSV file
            </Label>
            <Input
              id="portfolio-import-file"
              ref={inputRef}
              type="file"
              accept=".csv,text/csv"
              onChange={(event) => {
                setFile(event.target.files?.[0] ?? null);
                setResult(null);
              }}
            />
            <p className="text-xs text-muted-foreground">
              Upload up to 1,000 data rows. Blank rows are ignored.
            </p>
          </div>

          <div className="rounded-xl border bg-background/80 p-3">
            <p className="text-xs font-medium uppercase tracking-[0.18em] text-muted-foreground">
              Required template
            </p>
            <pre className="mt-3 overflow-x-auto rounded-lg bg-muted/40 p-3 text-xs">
              <code>{TEMPLATE_TEXT[mode]}</code>
            </pre>
          </div>

          <Button onClick={handleImport} disabled={!file || importMutation.isPending}>
            {importMutation.isPending ? "Importing..." : "Import portfolio CSV"}
          </Button>
        </CardContent>
      </Card>

      <div className="space-y-6">
        <Card className="border-border/70 bg-muted/20">
          <CardHeader>
            <CardTitle>Import summary</CardTitle>
            <CardDescription>
              Review added rows, duplicate skips, and any rejected rows from the last import.
            </CardDescription>
          </CardHeader>
          <CardContent>
            {result ? (
              <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
                <div className="rounded-xl border bg-background/80 p-3">
                  <p className="text-xs uppercase tracking-[0.18em] text-muted-foreground">
                    Rows received
                  </p>
                  <p className="mt-2 text-lg font-semibold">{result.summary.rowsReceived}</p>
                </div>
                <div className="rounded-xl border bg-background/80 p-3">
                  <p className="text-xs uppercase tracking-[0.18em] text-muted-foreground">
                    Holdings added
                  </p>
                  <p className="mt-2 text-lg font-semibold">{result.summary.holdingsAdded}</p>
                </div>
                <div className="rounded-xl border bg-background/80 p-3">
                  <p className="text-xs uppercase tracking-[0.18em] text-muted-foreground">
                    Pairs added
                  </p>
                  <p className="mt-2 text-lg font-semibold">{result.summary.pairsAdded}</p>
                </div>
                <div className="rounded-xl border bg-background/80 p-3">
                  <p className="text-xs uppercase tracking-[0.18em] text-muted-foreground">
                    Holding duplicates
                  </p>
                  <p className="mt-2 text-lg font-semibold">
                    {result.summary.duplicateHoldingsSkipped}
                  </p>
                </div>
                <div className="rounded-xl border bg-background/80 p-3">
                  <p className="text-xs uppercase tracking-[0.18em] text-muted-foreground">
                    Pair duplicates
                  </p>
                  <p className="mt-2 text-lg font-semibold">
                    {result.summary.duplicatePairsSkipped}
                  </p>
                </div>
                <div className="rounded-xl border bg-background/80 p-3">
                  <p className="text-xs uppercase tracking-[0.18em] text-muted-foreground">
                    Auto-added holdings
                  </p>
                  <p className="mt-2 text-lg font-semibold">
                    {result.summary.autoAddedHoldings}
                  </p>
                </div>
                <div className="rounded-xl border bg-background/80 p-3 sm:col-span-2 xl:col-span-3">
                  <div className="flex items-center justify-between gap-3">
                    <p className="text-xs uppercase tracking-[0.18em] text-muted-foreground">
                      Rejected rows
                    </p>
                    <Badge variant={result.summary.invalidRows > 0 ? "destructive" : "secondary"}>
                      {result.summary.invalidRows}
                    </Badge>
                  </div>
                </div>
              </div>
            ) : (
              <div className="rounded-xl border border-dashed bg-background/60 p-6 text-sm text-muted-foreground">
                Run an import to see the summary and row-level rejections here.
              </div>
            )}
          </CardContent>
        </Card>

        <Card className="border-border/70 bg-muted/20">
          <CardHeader>
            <CardTitle>Rejected rows</CardTitle>
            <CardDescription>
              Row numbers are 1-based and exclude the CSV header row.
            </CardDescription>
          </CardHeader>
          <CardContent>
            {result && result.errors.length > 0 ? (
              <div className="rounded-xl border bg-background/80">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Row</TableHead>
                      <TableHead>Code</TableHead>
                      <TableHead>Message</TableHead>
                      <TableHead>Raw value</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {result.errors.map((error) => (
                      <TableRow key={`${error.rowNumber}-${error.code}-${error.rawValue}`}>
                        <TableCell>{error.rowNumber}</TableCell>
                        <TableCell>{error.code}</TableCell>
                        <TableCell>{error.message}</TableCell>
                        <TableCell className="font-mono text-xs text-muted-foreground">
                          {error.rawValue || "-"}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            ) : (
              <div className="rounded-xl border border-dashed bg-background/60 p-6 text-sm text-muted-foreground">
                No rejected rows to display.
              </div>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
