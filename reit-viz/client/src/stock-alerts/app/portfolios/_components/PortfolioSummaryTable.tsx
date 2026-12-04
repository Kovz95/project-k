// Ported from stockalert/apps/ui/web/app/portfolios/_components/PortfolioSummaryTable.tsx by scripts/stock-alerts-port.mjs.
// Generated: edit the original (or the script), not this copy.
import type { Portfolio } from "../../../../../../server/stockAlerts/gen/alert/v1/alert";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/stock-alerts/components/ui/table";
import { Badge } from "@/stock-alerts/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/stock-alerts/components/ui/card";

type PortfolioSummaryTableProps = {
  portfolios: Portfolio[];
  showTitle?: boolean;
};

export function PortfolioSummaryTable({
  portfolios,
  showTitle = true,
}: PortfolioSummaryTableProps) {
  if (portfolios.length === 0) return null;

  return (
    <Card className="border-border/70">
      {showTitle ? (
        <CardHeader>
          <CardTitle>All portfolios summary</CardTitle>
        </CardHeader>
      ) : null}
      <CardContent>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Name</TableHead>
              <TableHead className="text-right">Stocks</TableHead>
              <TableHead className="text-right">Pairs</TableHead>
              <TableHead>Discord</TableHead>
              <TableHead>Status</TableHead>
              <TableHead>Last Updated</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {portfolios.map((p) => (
              <TableRow key={p.portfolioId}>
                <TableCell className="font-medium">{p.name}</TableCell>
                <TableCell className="text-right">{p.tickers.length}</TableCell>
                <TableCell className="text-right">{p.pairs.length}</TableCell>
                <TableCell>
                  {p.discordWebhook ? (
                    <Badge variant="default" className="text-xs">Set</Badge>
                  ) : (
                    <Badge variant="secondary" className="text-xs">None</Badge>
                  )}
                </TableCell>
                <TableCell>
                  <Badge variant={p.enabled ? "default" : "secondary"}>
                    {p.enabled ? "Enabled" : "Disabled"}
                  </Badge>
                </TableCell>
                <TableCell className="text-muted-foreground">
                  {p.lastUpdated ? p.lastUpdated.slice(0, 10) : "-"}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </CardContent>
    </Card>
  );
}
