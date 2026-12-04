// Ported from stockalert/apps/ui/web/app/alerts/_components/formatDate.ts (the Next UI, deleted in P8 Step 5).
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
