// Ported from stockalert/apps/ui/web/app/discord/tickers/_components/TickerChannelListCard.tsx by scripts/stock-alerts-port.mjs.
// Generated: edit the original (or the script), not this copy.
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/stock-alerts/components/ui/button";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/stock-alerts/components/ui/alert-dialog";
import { Card, CardContent, CardHeader, CardTitle } from "@/stock-alerts/components/ui/card";
import { Checkbox } from "@/stock-alerts/components/ui/checkbox";
import { Label } from "@/stock-alerts/components/ui/label";
import { Badge } from "@/stock-alerts/components/ui/badge";
import { Separator } from "@/stock-alerts/components/ui/separator";
import {
  useDeleteTickerDiscordChannel,
  useSendTickerDiscordChannelTestMessage,
  useUpdateTickerDiscordChannel,
} from "@/stock-alerts/lib/hooks/useDiscordTickers";
import type { TickerDiscordChannel } from "@/stock-alerts/actions/discord-ticker-actions";
import { TickerMultiSelect } from "@/stock-alerts/components/channel-rules/TickerMultiSelect";
import { PairMultiSelect } from "@/stock-alerts/components/channel-rules/PairMultiSelect";
import { TimeframeCheckboxes } from "@/stock-alerts/components/channel-rules/TimeframeCheckboxes";

interface Props {
  channel: TickerDiscordChannel;
}

export function TickerChannelListCard({ channel }: Props) {
  const updateMutation = useUpdateTickerDiscordChannel();
  const deleteMutation = useDeleteTickerDiscordChannel();
  const testMutation = useSendTickerDiscordChannelTestMessage();

  const [editing, setEditing] = useState(false);
  const [draftTickers, setDraftTickers] = useState<string[]>(channel.tickers);
  const [draftPairs, setDraftPairs] = useState<string[]>(channel.pairs);
  const [draftTimeframes, setDraftTimeframes] = useState<string[]>(channel.timeframes);

  async function handleToggleEnabled(checked: boolean) {
    const result = await updateMutation.mutateAsync({
      name: channel.name,
      patch: { enabled: checked },
    });
    if (!result.success) {
      toast.error(result.errorMessage ?? "Failed to update channel.");
    }
  }

  async function handleSaveEdits() {
    if (draftTickers.length === 0 && draftPairs.length === 0) {
      toast.error("A channel must have at least one ticker or pair.");
      return;
    }
    if (draftTimeframes.length === 0) {
      toast.error("A channel must have at least one timeframe.");
      return;
    }
    const result = await updateMutation.mutateAsync({
      name: channel.name,
      patch: {
        tickers: draftTickers,
        pairs: draftPairs,
        timeframes: draftTimeframes,
      },
    });
    if (result.success) {
      toast.success(`Channel "${channel.name}" updated.`);
      setEditing(false);
    } else {
      toast.error(result.errorMessage ?? "Failed to update channel.");
    }
  }

  function startEditing() {
    setDraftTickers(channel.tickers);
    setDraftPairs(channel.pairs);
    setDraftTimeframes(channel.timeframes);
    setEditing(true);
  }

  async function handleTest() {
    const result = await testMutation.mutateAsync(channel.name);
    if (result.success) {
      toast.success(`Test message sent to "${channel.name}".`);
    } else {
      toast.error(result.errorMessage ?? "Test message failed.");
    }
  }

  async function handleDelete() {
    const result = await deleteMutation.mutateAsync(channel.name);
    if (result.success) {
      toast.success(`Channel "${channel.name}" deleted.`);
    } else {
      toast.error(result.errorMessage ?? "Failed to delete channel.");
    }
  }

  return (
    <Card>
      <CardHeader className="pb-3">
        <div className="flex items-start justify-between gap-4">
          <div className="space-y-1">
            <CardTitle className="text-base">{channel.name}</CardTitle>
            <p className="text-sm text-muted-foreground">{channel.channelName}</p>
          </div>
          <Badge variant={channel.enabled ? "default" : "secondary"}>
            {channel.enabled ? "Enabled" : "Disabled"}
          </Badge>
        </div>
      </CardHeader>

      <CardContent className="space-y-4">
        {channel.description && (
          <p className="text-sm text-muted-foreground">{channel.description}</p>
        )}

        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <p className="text-xs font-medium text-muted-foreground uppercase tracking-wide">
              Routing ({channel.tickers.length} tickers, {channel.pairs.length} pairs)
            </p>
            {!editing && (
              <Button
                size="sm"
                variant="ghost"
                className="h-7 px-2 text-xs"
                onClick={startEditing}
              >
                Edit
              </Button>
            )}
          </div>

          {editing ? (
            <div className="space-y-4">
              <TickerMultiSelect value={draftTickers} onChange={setDraftTickers} />
              <div className="space-y-2">
                <p className="text-xs font-medium text-muted-foreground uppercase tracking-wide">
                  Pairs
                </p>
                <PairMultiSelect value={draftPairs} onChange={setDraftPairs} />
              </div>
              <div className="space-y-2">
                <p className="text-xs font-medium text-muted-foreground uppercase tracking-wide">
                  Timeframes
                </p>
                <TimeframeCheckboxes
                  value={draftTimeframes}
                  onChange={setDraftTimeframes}
                  idPrefix={`tc-edit-${channel.name}`}
                  disabled={updateMutation.isPending}
                />
              </div>
              <div className="flex gap-2">
                <Button
                  size="sm"
                  onClick={handleSaveEdits}
                  disabled={updateMutation.isPending}
                >
                  {updateMutation.isPending ? "Saving…" : "Save changes"}
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => setEditing(false)}
                  disabled={updateMutation.isPending}
                >
                  Cancel
                </Button>
              </div>
            </div>
          ) : (
            <>
              {channel.tickers.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {channel.tickers.map((t) => (
                    <Badge key={t} variant="outline" className="font-mono">
                      {t}
                    </Badge>
                  ))}
                </div>
              )}
              {channel.pairs.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-xs text-muted-foreground">Pairs:</span>
                  {channel.pairs.map((p) => (
                    <Badge key={p} variant="outline" className="font-mono">
                      {p}
                    </Badge>
                  ))}
                </div>
              )}
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-xs text-muted-foreground">Timeframes:</span>
                {channel.timeframes.length === 0 ? (
                  <span className="text-xs text-muted-foreground">all</span>
                ) : (
                  channel.timeframes.map((tf) => (
                    <Badge key={tf} variant="secondary" className="capitalize">
                      {tf}
                    </Badge>
                  ))
                )}
              </div>
            </>
          )}
        </div>

        <Separator />

        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-2">
            <Checkbox
              id={`enable-${channel.name}`}
              checked={channel.enabled}
              onCheckedChange={handleToggleEnabled}
              disabled={updateMutation.isPending}
            />
            <Label htmlFor={`enable-${channel.name}`} className="cursor-pointer">
              {channel.enabled ? "Enabled" : "Disabled"}
            </Label>
          </div>

          <div className="ml-auto flex gap-2">
            <Button
              size="sm"
              variant="outline"
              onClick={handleTest}
              disabled={testMutation.isPending}
            >
              {testMutation.isPending ? "Testing…" : "Test"}
            </Button>
            <AlertDialog>
              <AlertDialogTrigger asChild>
                <Button
                  size="sm"
                  variant="destructive"
                  disabled={deleteMutation.isPending}
                >
                  {deleteMutation.isPending ? "Deleting…" : "Delete"}
                </Button>
              </AlertDialogTrigger>
              <AlertDialogContent>
                <AlertDialogHeader>
                  <AlertDialogTitle>Delete &quot;{channel.name}&quot;?</AlertDialogTitle>
                  <AlertDialogDescription>
                    This permanently removes the ticker channel{" "}
                    <strong>{channel.name}</strong> and its routing configuration.
                    This action cannot be undone.
                  </AlertDialogDescription>
                </AlertDialogHeader>
                <AlertDialogFooter>
                  <AlertDialogCancel disabled={deleteMutation.isPending}>
                    Cancel
                  </AlertDialogCancel>
                  <AlertDialogAction
                    onClick={handleDelete}
                    disabled={deleteMutation.isPending}
                  >
                    {deleteMutation.isPending ? "Deleting…" : "Delete"}
                  </AlertDialogAction>
                </AlertDialogFooter>
              </AlertDialogContent>
            </AlertDialog>
          </div>
        </div>
      </CardContent>
    </Card>
  );
}
