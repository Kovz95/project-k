// Ported from stockalert/apps/ui/web/app/inbox/channels/_components/TickersTab.tsx (the Next UI, deleted in P8 Step 5).
import * as React from "react";
import { PlusIcon } from "lucide-react";
import { Button } from "@/stock-alerts/components/ui/button";
import { Badge } from "@/stock-alerts/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/stock-alerts/components/ui/card";
import { Label } from "@/stock-alerts/components/ui/label";
import { Skeleton } from "@/stock-alerts/components/ui/skeleton";
import { TickerMultiSelect } from "@/stock-alerts/components/channel-rules/TickerMultiSelect";
import { PairMultiSelect } from "@/stock-alerts/components/channel-rules/PairMultiSelect";
import { TIMEFRAME_OPTIONS, TimeframeCheckboxes } from "@/stock-alerts/components/channel-rules/TimeframeCheckboxes";
import { RULE_TAB_KINDS } from "@/stock-alerts/app/inbox/channels/_components/channelText";
import { ChannelSelect, EmptyState, ErrorState, normalizeTimeframes } from "@/stock-alerts/app/inbox/channels/_components/channel-ui";
import { RulesByChannel, useRuleEditor, type NewRule } from "@/stock-alerts/app/inbox/channels/_components/rules-shared";

export function TickersTab() {
  const editor = useRuleEditor(RULE_TAB_KINDS.tickers);
  const [channelId, setChannelId] = React.useState("");
  const [tickers, setTickers] = React.useState<string[]>([]);
  const [pairs, setPairs] = React.useState<string[]>([]);
  const [timeframes, setTimeframes] = React.useState<string[]>([...TIMEFRAME_OPTIONS]);

  if (editor.isLoading) return <Skeleton className="h-64 w-full" />;
  if (editor.error) return <ErrorState error={editor.error} />;
  if (editor.channels.length === 0) {
    return <EmptyState>Create a channel first (Channels tab), or import your Discord setup.</EmptyState>;
  }

  const count = tickers.length + pairs.length;

  async function add() {
    const tfs = normalizeTimeframes(timeframes);
    const added: NewRule[] = [
      ...tickers.map((value) => ({ kind: "ticker" as const, value, timeframes: tfs })),
      ...pairs.map((value) => ({ kind: "pair" as const, value, timeframes: tfs })),
    ];
    const ok = await editor.add(channelId, added, `Added ${count} rule${count === 1 ? "" : "s"}.`);
    if (ok) {
      setTickers([]);
      setPairs([]);
    }
  }

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader>
          <CardTitle className="text-base">Add tickers or pairs</CardTitle>
          <CardDescription>
            Every alert on these tickers is copied to the channel. A pair matches a ratio alert on those two
            tickers, in either order.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="max-w-sm space-y-1.5">
            <Label>Channel</Label>
            <ChannelSelect channels={editor.channels} value={channelId} onChange={setChannelId} />
          </div>
          <div className="grid gap-4 lg:grid-cols-2">
            <div className="space-y-1.5">
              <Label>Tickers</Label>
              <TickerMultiSelect value={tickers} onChange={setTickers} />
            </div>
            <div className="space-y-1.5">
              <Label>Pairs</Label>
              <PairMultiSelect value={pairs} onChange={setPairs} />
            </div>
          </div>
          <div className="space-y-1.5">
            <Label>Timeframes</Label>
            <TimeframeCheckboxes value={timeframes} onChange={setTimeframes} idPrefix="inbox-ticker-tf" />
          </div>
          <Button onClick={add} disabled={!channelId || count === 0 || timeframes.length === 0 || editor.isSaving}>
            <PlusIcon />
            {editor.isSaving ? "Saving…" : count > 0 ? `Add ${count} rule${count === 1 ? "" : "s"}` : "Add rules"}
          </Button>
        </CardContent>
      </Card>

      <section className="space-y-2">
        <h3 className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Rules</h3>
        <RulesByChannel
          channels={editor.channels}
          rules={editor.rules}
          renderValue={(r) => (
            <span className="flex items-center gap-2">
              <Badge variant="outline">{r.kind === "pair" ? "Pair" : "Ticker"}</Badge>
              <span className="font-mono text-sm">{r.value}</span>
            </span>
          )}
          onRemove={(r) => editor.remove(r)}
          disabled={editor.isSaving}
          empty="No ticker or pair rules yet."
        />
      </section>
    </div>
  );
}
