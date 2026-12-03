// Ported from stockalert/apps/ui/web/app/inbox/channels/_components/ConditionsTab.tsx by scripts/stock-alerts-port.mjs.
// Generated: edit the original (or the script), not this copy.
import * as React from "react";
import { PlusIcon } from "lucide-react";
import { Button } from "@/stock-alerts/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/stock-alerts/components/ui/card";
import { Label } from "@/stock-alerts/components/ui/label";
import { Skeleton } from "@/stock-alerts/components/ui/skeleton";
import { ConditionRuleInput } from "@/stock-alerts/components/channel-rules/ConditionRuleInput";
import { TIMEFRAME_OPTIONS, TimeframeCheckboxes } from "@/stock-alerts/components/channel-rules/TimeframeCheckboxes";
import type { ChannelRuleData } from "@/stock-alerts/actions/inbox-actions";
import { ChannelSelect, EmptyState, ErrorState, normalizeTimeframes } from "@/stock-alerts/app/inbox/channels/_components/channel-ui";
import { RulesByChannel, useRuleEditor } from "@/stock-alerts/app/inbox/channels/_components/rules-shared";

const KEYWORD_LABELS: Record<string, string> = {
  price_level: "Any price-level condition",
  multi_timeframe: "Any multi-timeframe condition",
};

function RuleValue({ rule }: { rule: ChannelRuleData }) {
  if (rule.kind === "all") return <span className="font-medium">Every alert</span>;
  if (KEYWORD_LABELS[rule.value]) return <span className="font-medium">{KEYWORD_LABELS[rule.value]}</span>;
  return <code className="block break-all rounded bg-muted px-2 py-1 font-mono text-xs">{rule.value}</code>;
}

export function ConditionsTab() {
  const editor = useRuleEditor(["condition", "all"]);
  const [channelId, setChannelId] = React.useState("");
  const [condition, setCondition] = React.useState("");
  const [timeframes, setTimeframes] = React.useState<string[]>([...TIMEFRAME_OPTIONS]);
  // Remounts the condition input after an add, so its mode resets too.
  const [formKey, setFormKey] = React.useState(0);
  const [catchAllChannel, setCatchAllChannel] = React.useState("");

  if (editor.isLoading) return <Skeleton className="h-64 w-full" />;
  if (editor.error) return <ErrorState error={editor.error} />;
  if (editor.channels.length === 0) {
    return <EmptyState>Create a channel first (Channels tab), or import your Discord setup.</EmptyState>;
  }

  async function addCondition() {
    const ok = await editor.add(channelId, [
      { kind: "condition", value: condition, timeframes: normalizeTimeframes(timeframes) },
    ]);
    if (ok) {
      setCondition("");
      setFormKey((k) => k + 1);
    }
  }

  async function addCatchAll() {
    const ok = await editor.add(catchAllChannel, [{ kind: "all", value: "", timeframes: [] }], "Every alert now also goes to this channel.");
    if (ok) setCatchAllChannel("");
  }

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader>
          <CardTitle className="text-base">Add a condition rule</CardTitle>
          <CardDescription>
            An alert with a matching condition is copied to the channel, on top of its economy route. The
            same matching as Discord custom channels: an exact condition, or a category.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="max-w-sm space-y-1.5">
            <Label>Channel</Label>
            <ChannelSelect channels={editor.channels} value={channelId} onChange={setChannelId} />
          </div>
          <ConditionRuleInput key={formKey} value={condition} onChange={setCondition} />
          <div className="space-y-1.5">
            <Label>Timeframes</Label>
            <TimeframeCheckboxes value={timeframes} onChange={setTimeframes} idPrefix="inbox-cond-tf" />
          </div>
          <Button onClick={addCondition} disabled={!channelId || !condition.trim() || timeframes.length === 0 || editor.isSaving}>
            <PlusIcon />
            {editor.isSaving ? "Saving…" : "Add rule"}
          </Button>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Catch-all</CardTitle>
          <CardDescription>Copy every triggered alert to a channel, whatever its ticker or conditions.</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-wrap items-end gap-3">
          <div className="w-full max-w-sm space-y-1.5">
            <Label>Channel</Label>
            <ChannelSelect channels={editor.channels} value={catchAllChannel} onChange={setCatchAllChannel} />
          </div>
          <Button variant="outline" onClick={addCatchAll} disabled={!catchAllChannel || editor.isSaving}>
            <PlusIcon />
            Add catch-all
          </Button>
        </CardContent>
      </Card>

      <section className="space-y-2">
        <h3 className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Rules</h3>
        <RulesByChannel
          channels={editor.channels}
          rules={editor.rules}
          renderValue={(r) => <RuleValue rule={r} />}
          onRemove={(r) => editor.remove(r)}
          disabled={editor.isSaving}
          empty="No condition rules yet."
        />
      </section>
    </div>
  );
}
