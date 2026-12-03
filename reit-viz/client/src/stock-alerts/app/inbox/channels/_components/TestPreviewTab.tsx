// Ported from stockalert/apps/ui/web/app/inbox/channels/_components/TestPreviewTab.tsx by scripts/stock-alerts-port.mjs.
// Generated: edit the original (or the script), not this copy.
import * as React from "react";
import { toast } from "sonner";
import { SearchIcon, SendIcon } from "lucide-react";
import { Button } from "@/stock-alerts/components/ui/button";
import { Badge } from "@/stock-alerts/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/stock-alerts/components/ui/card";
import { Input } from "@/stock-alerts/components/ui/input";
import { Label } from "@/stock-alerts/components/ui/label";
import { Textarea } from "@/stock-alerts/components/ui/textarea";
import { Skeleton } from "@/stock-alerts/components/ui/skeleton";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/stock-alerts/components/ui/select";
import { TIMEFRAME_OPTIONS } from "@/stock-alerts/components/channel-rules/TimeframeCheckboxes";
import { useInboxChannels, usePreviewInboxRouting, useSendInboxTestNotification } from "@/stock-alerts/lib/hooks/useInbox";
import type { PreviewRoutingData } from "@/stock-alerts/actions/inbox-actions";
import { ChannelDot, ChannelSelect, EmptyState, ErrorState } from "@/stock-alerts/app/inbox/channels/_components/channel-ui";

export function TestPreviewTab() {
  const channelsQ = useInboxChannels();
  if (channelsQ.isLoading) return <Skeleton className="h-64 w-full" />;
  if (channelsQ.error) return <ErrorState error={channelsQ.error} />;
  return (
    <div className="grid gap-6 xl:grid-cols-2">
      <PreviewCard />
      <SendTestCard />
    </div>
  );
}

function SendTestCard() {
  const channels = useInboxChannels().data?.channels ?? [];
  const send = useSendInboxTestNotification();
  const [channelId, setChannelId] = React.useState("");

  async function run() {
    const res = await send.mutateAsync(channelId);
    const name = channels.find((c) => c.id === channelId)?.name ?? "the channel";
    if (res.ok) toast.success(`Test alert #${res.data} delivered to ${name}.`);
    else toast.error(res.error);
  }

  return (
    <Card className="self-start">
      <CardHeader>
        <CardTitle className="text-base">Send a test alert</CardTitle>
        <CardDescription>
          Stores a sample alert in one channel only, whatever its routes and rules. Discord gets nothing.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-wrap items-end gap-3">
        {channels.length === 0 ? (
          <EmptyState>Create a channel first.</EmptyState>
        ) : (
          <>
            <div className="w-full max-w-sm space-y-1.5">
              <Label>Channel</Label>
              <ChannelSelect channels={channels} value={channelId} onChange={setChannelId} />
            </div>
            <Button onClick={run} disabled={!channelId || send.isPending}>
              <SendIcon />
              {send.isPending ? "Sending…" : "Send test"}
            </Button>
          </>
        )}
      </CardContent>
    </Card>
  );
}

function PreviewCard() {
  const preview = usePreviewInboxRouting();
  const [ticker, setTicker] = React.useState("");
  const [pair, setPair] = React.useState("");
  const [timeframe, setTimeframe] = React.useState("daily");
  const [conditions, setConditions] = React.useState("");
  const [result, setResult] = React.useState<PreviewRoutingData | null>(null);

  async function run(e: React.FormEvent) {
    e.preventDefault();
    const res = await preview.mutateAsync({
      ticker: ticker.trim(),
      pair: pair.trim(),
      timeframe,
      conditions: conditions.split("\n").map((c) => c.trim()).filter(Boolean),
    });
    if (res.ok) setResult(res.data);
    else {
      setResult(null);
      toast.error(res.error);
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Where would an alert go?</CardTitle>
        <CardDescription>
          Describe an alert to see which channels would receive it, and why. Nothing is stored.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-5">
        <form onSubmit={run} className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-3">
            <div className="space-y-1.5">
              <Label htmlFor="preview-ticker">Ticker</Label>
              <Input id="preview-ticker" value={ticker} onChange={(e) => setTicker(e.target.value)} placeholder="AAPL" />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="preview-pair">Pair (ratio alert)</Label>
              <Input id="preview-pair" value={pair} onChange={(e) => setPair(e.target.value)} placeholder="XLK/SPY" />
            </div>
            <div className="space-y-1.5">
              <Label>Timeframe</Label>
              <Select value={timeframe} onValueChange={setTimeframe}>
                <SelectTrigger className="w-full capitalize">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {TIMEFRAME_OPTIONS.map((tf) => (
                    <SelectItem key={tf} value={tf} className="capitalize">
                      {tf}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="preview-conditions">Conditions (one per line, optional)</Label>
            <Textarea
              id="preview-conditions"
              value={conditions}
              onChange={(e) => setConditions(e.target.value)}
              rows={3}
              placeholder="rsi(14)[-1] < 30"
              className="font-mono text-xs"
            />
          </div>
          <Button type="submit" disabled={(!ticker.trim() && !pair.trim()) || preview.isPending}>
            <SearchIcon />
            {preview.isPending ? "Checking…" : "Preview"}
          </Button>
        </form>

        {result && <PreviewResult result={result} />}
      </CardContent>
    </Card>
  );
}

function PreviewResult({ result }: { result: PreviewRoutingData }) {
  const channels = useInboxChannels().data?.channels ?? [];
  const color = (id: string) => channels.find((c) => c.id === id)?.color ?? "";
  return (
    <div className="space-y-3 rounded-lg border border-border p-4">
      <div className="flex flex-wrap gap-2 text-sm">
        <Badge variant="outline">Economy: {result.economy || "unknown"}</Badge>
        {result.isEtf && <Badge variant="outline">ETF</Badge>}
        <Badge variant="outline">Route: {result.routeKey || "none"}</Badge>
      </div>
      {result.matches.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          No channel would receive it. It would still appear under All alerts.
        </p>
      ) : (
        <ul className="space-y-2">
          {result.matches.map((m) => (
            <li key={m.channelId} className="flex items-start gap-2">
              <ChannelDot color={color(m.channelId)} className="mt-1.5" />
              <div>
                <p className="font-medium">{m.channelName}</p>
                <ul className="text-xs text-muted-foreground">
                  {m.reasons.map((r) => (
                    <li key={r}>{r}</li>
                  ))}
                </ul>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
