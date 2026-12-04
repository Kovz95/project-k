// The alert app's two redirect-only routes (server components in Next, so the
// port script doesn't copy them): /alerts/history and /alerts/health were
// merged into Alert Monitoring. Same targets as
// stockalert/apps/ui/web/app/alerts/{history,health}/page.tsx.
import { useEffect } from "react";
import { useRouter, useSearchParams } from "@/stock-alerts/lib/nav";

function Redirect({ to }: { to: string }) {
  const router = useRouter();
  useEffect(() => router.replace(to), [router, to]);
  return null;
}

/** /alerts/history[?ticker=X][&tab=browse] → the By ticker (or Browse) tab. */
export function AlertHistoryRedirect() {
  const sp = useSearchParams();
  const params = new URLSearchParams({ tab: sp.get("tab") === "browse" ? "browse" : "by-ticker" });
  const ticker = sp.get("ticker");
  if (ticker) params.set("ticker", ticker);
  return <Redirect to={`/alerts/audit?${params.toString()}`} />;
}

/** /alerts/health → the Errors tab. */
export function AlertHealthRedirect() {
  return <Redirect to="/alerts/audit?tab=errors" />;
}
