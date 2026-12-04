// Ported from stockalert/apps/ui/web/app/discord/_components/DiscordMetrics.tsx by scripts/stock-alerts-port.mjs.
// Generated: edit the original (or the script), not this copy.
import { Card, CardContent, CardHeader, CardTitle } from "@/stock-alerts/components/ui/card";
import type { HourlyDiscordConfig } from "@/stock-alerts/lib/hooks/useDiscord";

export function DiscordMetrics({
  config,
  routingLabel,
}: {
  config: HourlyDiscordConfig;
  routingLabel: string;
}) {
  return (
    <div className="grid gap-4 md:grid-cols-3">
      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-sm font-medium text-muted-foreground">
            {routingLabel}
          </CardTitle>
        </CardHeader>
        <CardContent>
          <span className="text-xl font-semibold">
            {config.enableIndustryRouting ? "Enabled" : "Disabled"}
          </span>
        </CardContent>
      </Card>
      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-sm font-medium text-muted-foreground">
            Configured Channels
          </CardTitle>
        </CardHeader>
        <CardContent>
          <span className="text-xl font-semibold">
            {config.configuredCount}/{config.totalCount}
          </span>
        </CardContent>
      </Card>
      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-sm font-medium text-muted-foreground">
            Routing Logs
          </CardTitle>
        </CardHeader>
        <CardContent>
          <span className="text-xl font-semibold">
            {config.logRoutingDecisions ? "Enabled" : "Disabled"}
          </span>
        </CardContent>
      </Card>
    </div>
  );
}
