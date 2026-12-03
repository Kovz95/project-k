// Ported from stockalert/apps/ui/web/app/alerts/_components/formatDate.ts by scripts/stock-alerts-port.mjs.
// Generated: edit the original (or the script), not this copy.
export function formatAlertDate(dateStr: string | null): string {
  if (!dateStr) return "—";
  return new Date(dateStr).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}
