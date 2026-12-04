// Ported from stockalert/apps/ui/web/app/alerts/audit/_components/formatAuditDate.ts (the Next UI, deleted in P8 Step 5).
const EASTERN = "America/New_York";

export function formatAuditDateTime(date: Date | undefined): string {
  if (!date) return "—";
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: EASTERN,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  }).format(new Date(date));
}

export function formatAuditDateShort(date: Date | undefined): string {
  if (!date) return "—";
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: EASTERN,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(new Date(date));
}
