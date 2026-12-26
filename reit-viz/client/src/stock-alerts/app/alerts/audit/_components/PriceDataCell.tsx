// The audit tables' "Price data" cell. A check the checker skipped (the alert had already fired that day, or was
// off) read no price on purpose: it says Skipped with why, not "No", which is a check whose prices failed.
import { TableCell } from "@/stock-alerts/components/ui/table";
import { auditSkipReason, type AuditSkipRow } from "@shared/auditSkip";

export function PriceDataCell({ row }: { row: AuditSkipRow }) {
  const skipped = auditSkipReason(row);
  if (skipped) return <TableCell className="text-muted-foreground" title={`Not checked: ${skipped}`}>Skipped</TableCell>;
  return <TableCell>{row.priceDataPulled ? "Yes" : "No"}</TableCell>;
}
