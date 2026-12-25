// The alert app's redirect-only routes (server components in its Next UI,
// deleted in P8 Step 5), with the same targets:
// - /alerts/history and /alerts/health, merged into Alert Monitoring;
// - /discord/{hourly,daily,weekly,monthly}, now tabs of Discord Channels;
// and viz's own: /portfolios, the Portfolios page, which became Lists (plan L4).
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

/** /portfolios → Lists (docs/valuation-alerts-and-lists-plan.md, L4). */
export function PortfoliosRedirect() {
  return <Redirect to="/lists" />;
}

/** /discord/<tf> → Discord Channels on that timeframe's tab. */
export const DISCORD_TIMEFRAME_REDIRECTS = (["hourly", "daily", "weekly", "monthly"] as const).map((tf) => ({
  path: `/discord/${tf}`,
  component: function DiscordTimeframeRedirect() {
    return <Redirect to={`/discord?tf=${tf}`} />;
  },
}));
