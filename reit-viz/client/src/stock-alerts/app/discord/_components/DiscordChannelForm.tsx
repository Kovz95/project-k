// Ported from stockalert/apps/ui/web/app/discord/_components/DiscordChannelForm.tsx (the Next UI, deleted in P8 Step 5).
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
  // The stored webhook stays on the server (server/stockAlerts/discordView.ts): the page knows only whether one is
  // set (`configured`), and this field holds a new one being pasted in.
  const [webhookUrl, setWebhookUrl] = useState("");

  async function handleSave() {
    if (!webhookUrl.trim()) {
      toast.warning("Please enter a webhook URL before saving.");
      return;
    }
    try {
      const result = await onSave(channel.name, webhookUrl.trim());
      if (result.success) {
        toast.success(`Updated webhook for ${channel.name}`);
        setWebhookUrl("");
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
          <p className="text-xs text-muted-foreground" data-testid="discord-webhook-state">
            {channel.configured ? "A webhook is set. Paste a new one to replace it." : "No webhook yet."}
          </p>
          <Input
            id={`webhook-${channel.name}`}
            type="password"
            autoComplete="off"
            placeholder={channel.configured ? "Paste a new webhook URL to replace it" : "No webhook configured — paste one to set it"}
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
