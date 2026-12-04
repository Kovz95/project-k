// Ported from stockalert/apps/ui/web/app/alerts/_components/AlertsEmpty.tsx by scripts/stock-alerts-port.mjs.
// Generated: edit the original (or the script), not this copy.
type AlertsEmptyProps = {
  /** When set, show "no results for search" copy instead of "no alerts configured". */
  searchQuery?: string;
};

export function AlertsEmpty({ searchQuery }: AlertsEmptyProps) {
  return (
    <div className="rounded-lg border border-dashed p-8 text-center">
      <p className="text-muted-foreground">
        {searchQuery
          ? "No alerts match your filters. Try different terms or clear the filters."
          : "No alerts match your filters."}
      </p>
    </div>
  );
}
