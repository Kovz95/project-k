// Ported from stockalert/apps/ui/web/app/inbox/channels/_components/SystemTab.tsx by scripts/stock-alerts-port.mjs.
// Generated: edit the original (or the script), not this copy.
import * as React from "react";
import { toast } from "sonner";
import { PlusIcon, ServerIcon } from "lucide-react";
import { Button } from "@/stock-alerts/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/stock-alerts/components/ui/card";
import { Label } from "@/stock-alerts/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/stock-alerts/components/ui/select";
import { Skeleton } from "@/stock-alerts/components/ui/skeleton";
import { TIMEFRAME_OPTIONS, TimeframeCheckboxes } from "@/stock-alerts/components/channel-rules/TimeframeCheckboxes";
import { useCreateInboxChannel, useSetChannelRules } from "@/stock-alerts/lib/hooks/useInbox";
import type { ChannelRuleData, InboxSystemLevel } from "@/stock-alerts/actions/inbox-actions";
import { ChannelSelect, ErrorState, normalizeTimeframes } from "@/stock-alerts/app/inbox/channels/_components/channel-ui";
import { RulesByChannel, useRuleEditor } from "@/stock-alerts/app/inbox/channels/_components/rules-shared";

const LEVELS: { value: InboxSystemLevel; label: string; detail: string }[] = [
  { value: "info", label: "Everything", detail: "started, complete, skipped, failed, worker online/stopped" },
  { value: "warning", label: "Skipped and failed", detail: "jobs that were skipped (e.g. prices not published yet) or failed" },
  { value: "error", label: "Failed only", detail: "jobs that failed" },
];

const levelLabel = (v: string) => LEVELS.find((l) => l.value === v)?.label ?? v;

/**
 * Rules that send the scheduler worker's status messages to channels: the
 * messages the Discord status webhooks get. They're stored only for channels
 * with a rule here, and never shown under All alerts.
 */
export function SystemTab() {
  const editor = useRuleEditor(["system"]);
  const createChannel = useCreateInboxChannel();
  const setRules = useSetChannelRules();
  const [channelId, setChannelId] = React.useState("");
  const [level, setLevel] = React.useState<InboxSystemLevel>("info");
  const [timeframes, setTimeframes] = React.useState<string[]>([...TIMEFRAME_OPTIONS]);

  if (editor.isLoading) return <Skeleton className="h-64 w-full" />;
  if (editor.error) return <ErrorState error={editor.error} />;

  const hasSystemChannel = editor.channels.some((c) => c.name.toLowerCase() === "system");
  const busy = editor.isSaving || createChannel.isPending || setRules.isPending;

  async function addRule() {
    const ok = await editor.add(
      channelId,
      [{ kind: "system", value: level, timeframes: normalizeTimeframes(timeframes) }],
      "Worker status will go to this channel."
    );
    if (ok) setChannelId("");
  }

  async function quickCreate() {
    const created = await createChannel.mutateAsync({
      name: "System",
      description: "Scheduler worker status: jobs started, finished, skipped and failed.",
      color: "slate",
    });
    if (!created.ok) {
      toast.error(created.error);
      return;
    }
    const res = await setRules.mutateAsync({
      channelId: created.data.id,
      rules: [{ kind: "system", value: "info", timeframes: [] }],
      replaceKinds: ["system"],
    });
    if (res.ok) toast.success("Created the System channel. Worker status messages will appear there.");
    else toast.error(res.error);
  }

  return (
    <div className="space-y-6">
      {!hasSystemChannel && editor.rules.length === 0 && (
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <ServerIcon className="size-4" />
              Quick start
            </CardTitle>
            <CardDescription>
              Create a channel named System that gets every worker status message, on every timeframe. You can
              narrow it afterwards.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <Button onClick={quickCreate} disabled={busy}>
              <PlusIcon />
              Create a System channel
            </Button>
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Send worker status to a channel</CardTitle>
          <CardDescription>
            The scheduler&apos;s status messages, the ones the Discord status webhooks get: a job started,
            finished (with its price and alert counts), was skipped or failed, and the worker coming online or
            stopping. They go only to channels with a rule here, never to All alerts, and are stored only once
            such a channel exists. Routine messages (started, complete, online) are listed and counted but don&apos;t
            pop up; skipped and failed jobs do. Mute the channel to keep it out of the Inbox badge.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {editor.channels.length === 0 ? (
            <p className="text-sm text-muted-foreground">Create a channel first (Channels tab, or the quick start above).</p>
          ) : (
            <>
              <div className="flex flex-wrap gap-4">
                <div className="w-full max-w-sm space-y-1.5">
                  <Label>Channel</Label>
                  <ChannelSelect channels={editor.channels} value={channelId} onChange={setChannelId} />
                </div>
                <div className="w-full max-w-xs space-y-1.5">
                  <Label htmlFor="inbox-system-level">Show</Label>
                  <Select value={level} onValueChange={(v) => setLevel(v as InboxSystemLevel)}>
                    <SelectTrigger id="inbox-system-level" className="w-full">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {LEVELS.map((l) => (
                        <SelectItem key={l.value} value={l.value}>
                          {l.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <p className="text-xs text-muted-foreground">{LEVELS.find((l) => l.value === level)?.detail}</p>
                </div>
              </div>
              <div className="space-y-1.5">
                <Label>Timeframes</Label>
                <TimeframeCheckboxes value={timeframes} onChange={setTimeframes} idPrefix="inbox-system-tf" />
              </div>
              <Button onClick={addRule} disabled={!channelId || timeframes.length === 0 || busy}>
                <PlusIcon />
                {editor.isSaving ? "Saving…" : "Add rule"}
              </Button>
            </>
          )}
        </CardContent>
      </Card>

      <section className="space-y-2">
        <h3 className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Rules</h3>
        <RulesByChannel
          channels={editor.channels}
          rules={editor.rules}
          renderValue={(r: ChannelRuleData) => <span className="font-medium">{levelLabel(r.value)}</span>}
          onRemove={(r) => editor.remove(r)}
          disabled={busy}
          empty="No system rules yet: worker status messages aren't stored."
        />
      </section>
    </div>
  );
}
