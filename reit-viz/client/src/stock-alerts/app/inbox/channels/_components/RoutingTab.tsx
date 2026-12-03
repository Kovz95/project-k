// Ported from stockalert/apps/ui/web/app/inbox/channels/_components/RoutingTab.tsx by scripts/stock-alerts-port.mjs.
// Generated: edit the original (or the script), not this copy.
import * as React from "react";
import { toast } from "sonner";
import { CopyIcon } from "lucide-react";
import { Button } from "@/stock-alerts/components/ui/button";
import { Badge } from "@/stock-alerts/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/stock-alerts/components/ui/card";
import { Skeleton } from "@/stock-alerts/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/stock-alerts/components/ui/table";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/stock-alerts/components/ui/select";
import { useCopyInboxRoutes, useInboxChannels, useInboxRouteMatrix, useSetInboxRoute } from "@/stock-alerts/lib/hooks/useInbox";
import type { InboxChannelData } from "@/stock-alerts/actions/inbox-actions";
import { ChannelSelect, EmptyState, ErrorState } from "@/stock-alerts/app/inbox/channels/_components/channel-ui";

/** Rows that aren't RBICS economies, and what lands there. */
const SPECIAL_KEYS: Record<string, string> = {
  ETFs: "ETF tickers",
  Pairs: "ratio alerts",
  General: "fallback when an alert's own row has no channel",
};

export function RoutingTab() {
  const matrix = useInboxRouteMatrix();
  const channelsQ = useInboxChannels();
  const channels = channelsQ.data?.channels ?? [];

  if (matrix.isLoading || channelsQ.isLoading) {
    return (
      <div className="space-y-2">
        {Array.from({ length: 6 }).map((_, i) => (
          <Skeleton key={i} className="h-9 w-full" />
        ))}
      </div>
    );
  }
  if (matrix.error) return <ErrorState error={matrix.error} />;
  if (channelsQ.error) return <ErrorState error={channelsQ.error} />;
  if (!matrix.data) return null;

  const { routeKeys, timeframes, routes } = matrix.data;
  const cell = new Map(routes.map((r) => [`${r.routeKey}\u0000${r.timeframe}`, r.channelId]));
  // The server lists economies, then ETFs/Pairs/General, then keys that only
  // a leftover route still uses.
  const lastSpecial = Math.max(...Object.keys(SPECIAL_KEYS).map((k) => routeKeys.indexOf(k)));

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader>
          <CardTitle className="text-base">Economy routing</CardTitle>
          <CardDescription>
            Each alert goes to exactly one channel here, chosen the way Discord chooses its webhook:
            Pairs for a ratio alert, ETFs for an ETF, otherwise the ticker&apos;s RBICS economy. When that
            row has no channel for the alert&apos;s timeframe, General catches it. Rules in the other tabs add
            channels on top of this one.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {channels.length === 0 ? (
            <EmptyState>Create a channel first (Channels tab), or import your Discord setup.</EmptyState>
          ) : (
            <>
              <CopyColumn timeframes={timeframes} />
              <div className="overflow-x-auto rounded-lg border border-border">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead className="min-w-48">Route</TableHead>
                      {timeframes.map((tf) => (
                        <TableHead key={tf} className="min-w-44 capitalize">
                          {tf}
                        </TableHead>
                      ))}
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {routeKeys.map((key, i) => (
                      <TableRow key={key}>
                        <TableCell className="align-middle">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-medium">{key}</span>
                            {lastSpecial >= 0 && i > lastSpecial && (
                              <Badge variant="destructive" title="No ticker has this economy any more; clear the row">
                                unused
                              </Badge>
                            )}
                          </div>
                          {SPECIAL_KEYS[key] && <p className="text-xs text-muted-foreground">{SPECIAL_KEYS[key]}</p>}
                        </TableCell>
                        {timeframes.map((tf) => (
                          <TableCell key={tf}>
                            <RouteCellSelect
                              routeKey={key}
                              timeframe={tf}
                              channelId={cell.get(`${key}\u0000${tf}`) ?? ""}
                              channels={channels}
                            />
                          </TableCell>
                        ))}
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            </>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

function RouteCellSelect({
  routeKey,
  timeframe,
  channelId,
  channels,
}: {
  routeKey: string;
  timeframe: string;
  channelId: string;
  channels: InboxChannelData[];
}) {
  const setRoute = useSetInboxRoute();
  // Show the choice at once; the refetch after the save confirms it.
  const [optimistic, setOptimistic] = React.useState<{ base: string; value: string } | null>(null);
  const value = optimistic && optimistic.base === channelId ? optimistic.value : channelId;

  async function change(next: string) {
    if (next === value) return;
    setOptimistic({ base: channelId, value: next });
    const res = await setRoute.mutateAsync({ routeKey, timeframe, channelId: next });
    if (!res.ok) {
      setOptimistic(null);
      toast.error(res.error);
    }
  }

  return (
    <ChannelSelect
      channels={channels}
      value={value}
      onChange={change}
      noneLabel="—"
      placeholder="—"
      size="sm"
      disabled={setRoute.isPending}
    />
  );
}

function CopyColumn({ timeframes }: { timeframes: string[] }) {
  const copy = useCopyInboxRoutes();
  const [from, setFrom] = React.useState("daily");
  const [to, setTo] = React.useState("weekly");

  async function run() {
    const res = await copy.mutateAsync({ from, to });
    if (res.ok) toast.success(`Copied ${res.data} route${res.data === 1 ? "" : "s"} from ${from} to ${to}.`);
    else toast.error(res.error);
  }

  const tfSelect = (value: string, onChange: (v: string) => void, label: string) => (
    <Select value={value} onValueChange={onChange}>
      <SelectTrigger size="sm" className="w-32 capitalize" aria-label={label}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {timeframes.map((tf) => (
          <SelectItem key={tf} value={tf} className="capitalize">
            {tf}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );

  return (
    <div className="flex flex-wrap items-center gap-2 text-sm">
      <span className="text-muted-foreground">Copy column</span>
      {tfSelect(from, setFrom, "Copy from timeframe")}
      <span className="text-muted-foreground">to</span>
      {tfSelect(to, setTo, "Copy to timeframe")}
      <Button size="sm" variant="outline" onClick={run} disabled={from === to || copy.isPending}>
        <CopyIcon />
        {copy.isPending ? "Copying…" : "Copy"}
      </Button>
      <span className="text-xs text-muted-foreground">Replaces every cell of the target column.</span>
    </div>
  );
}
