import { redirect } from "next/navigation";

/**
 * /alerts/history was merged into the Alert Monitoring hub. Redirect to the
 * equivalent tab, preserving a `?ticker=` deep link (the old "View full history"
 * links and external bookmarks still work).
 */
export default async function AlertHistoryRedirect({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const sp = await searchParams;
  const rawTicker = sp.ticker;
  const ticker = typeof rawTicker === "string" ? rawTicker : "";
  const tab = sp.tab === "browse" ? "browse" : "by-ticker";

  const params = new URLSearchParams({ tab });
  if (ticker) params.set("ticker", ticker);
  redirect(`/alerts/audit?${params.toString()}`);
}
