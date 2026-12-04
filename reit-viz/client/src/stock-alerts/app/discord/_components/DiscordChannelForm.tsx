// Ported from stockalert/apps/ui/web/app/discord/_components/DiscordChannelForm.tsx by scripts/stock-alerts-port.mjs.
// Generated: edit the original (or the script), not this copy.
import { useState } from "react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/stock-alerts/components/ui/card";
import { Button } from "@/stock-alerts/components/ui/button";
import { Input } from "@/stock-alerts/components/ui/input";
import { Label } from "@/stock-alerts/components/ui/label";
import type { HourlyChannelInfo } from "@/stock-alerts/actions/discord-hourly-actions";
import { toast } from "sonner";

export function DiscordChannelForm({
  channel,
  prefixIcon,
  onSave,
  isPending,
  saveButtonLabel,
}: {
  channel: HourlyChannelInfo;
  prefixIcon: string;
  onSave: (channelName: string, webhookUrl: string) => Promise<{ success: boolean; errorMessage?: string }>;
  isPending: boolean;
  saveButtonLabel?: string;
}) {
  // Pre-fill with the currently-configured webhook URL so it's visible/editable.
  const [webhookUrl, setWebhookUrl] = useState(channel.webhookUrl ?? "");
  // Resync local state when the prop changes (e.g. after "Copy Base Webhooks"),
  // without clobbering a value the user is actively editing. Uses React's
  // "adjust state during render" pattern (tracking the last synced prop value)
  // rather than an effect, so there's no cascading-render round-trip.
  const [lastSynced, setLastSynced] = useState(channel.webhookUrl ?? "");
  if (channel.webhookUrl !== lastSynced) {
    setWebhookUrl(channel.webhookUrl ?? "");
    setLastSynced(channel.webhookUrl ?? "");
  }

  async function handleSave() {
    if (!webhookUrl.trim()) {
      toast.warning("Please enter a webhook URL before saving.");
      return;
    }
    try {
      const result = await onSave(channel.name, webhookUrl.trim());
      if (result.success) {
        toast.success(`Updated webhook for ${channel.name}`);
        setWebhookUrl(webhookUrl.trim());
      } else {
        toast.error(result.errorMessage ?? `Failed to update ${channel.name}`);
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : `Failed to update ${channel.name}`);
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-sm font-medium">
          {prefixIcon} {channel.name} — {channel.channelName}
        </CardTitle>
        <CardDescription>
          {channel.description || "No description provided."}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        <div className="space-y-2">
          <Label htmlFor={`webhook-${channel.name}`}>Webhook URL</Label>
          <Input
            id={`webhook-${channel.name}`}
            type="text"
            placeholder="No webhook configured — paste one to set it"
            value={webhookUrl}
            onChange={(e) => setWebhookUrl(e.target.value)}
            className="font-mono text-xs"
          />
        </div>
        <Button
          size="sm"
          onClick={handleSave}
          disabled={isPending || !webhookUrl.trim()}
        >
          {isPending ? "Saving…" : saveButtonLabel ?? `Save ${channel.name}`}
        </Button>
      </CardContent>
    </Card>
  );
}
