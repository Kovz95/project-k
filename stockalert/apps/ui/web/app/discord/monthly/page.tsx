"use client";

import {
  useMonthlyDiscordConfig,
  useCopyBaseToMonthly,
  useUpdateMonthlyChannelWebhook,
  useResolveMonthlyChannelForTicker,
  useSendMonthlyTestMessage,
} from "@/lib/hooks/useHourlyDiscord";
import { DiscordMetrics, DiscordChannelForm, DiscordTestSection } from "../_components";
import { Button } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { toast } from "sonner";

const SPECIAL_CHANNELS = new Set([
  "ETFs",
  "Pairs",
  "General",
  "Futures",
  "Failed_Price_Updates",
]);

export default function MonthlyDiscordPage() {
  const { data: config, isLoading, error } = useMonthlyDiscordConfig();
  const copyBaseToMonthly = useCopyBaseToMonthly();
  const updateWebhook = useUpdateMonthlyChannelWebhook();
  const resolve = useResolveMonthlyChannelForTicker();
  const sendTest = useSendMonthlyTestMessage();

  async function handleCopyBaseToMonthly() {
    const result = await copyBaseToMonthly.mutateAsync();
    if (result.success) {
      toast.success("Copied base webhooks into monthly configuration.");
    } else {
      toast.error(result.errorMessage ?? "Failed to copy.");
    }
  }

  if (isLoading) {
    return (
      <div className="p-8">
        <p className="text-muted-foreground">Loading monthly Discord config…</p>
      </div>
    );
  }

  if (error) {
    return (
      <div className="p-8">
        <p className="text-destructive">Error loading config: {error.message}</p>
      </div>
    );
  }

  if (!config) {
    return (
      <div className="p-8">
        <p className="text-muted-foreground">No config loaded.</p>
      </div>
    );
  }

  const economyChannels = config.channels.filter((ch) => !SPECIAL_CHANNELS.has(ch.name));
  const specialChannels = config.channels.filter((ch) => SPECIAL_CHANNELS.has(ch.name));

  return (
    <div className="p-8 max-w-4xl">
      <h1 className="text-2xl font-bold mb-2">Monthly Discord Channel Management</h1>
      <p className="text-muted-foreground mb-6">
        Configure dedicated Discord webhooks for <strong>monthly</strong> timeframe alerts.
      </p>

      <DiscordMetrics config={config} routingLabel="Monthly Routing" />

      <div className="mt-4">
        <Button
          variant="outline"
          onClick={handleCopyBaseToMonthly}
          disabled={copyBaseToMonthly.isPending}
        >
          {copyBaseToMonthly.isPending ? "Copying…" : "Copy Base Webhooks → Monthly"}
        </Button>
        <span className="ml-2 text-xs text-muted-foreground">
          Populate monthly channels using the base (default) webhook URLs.
        </span>
      </div>

      <Separator className="my-6" />

      <h2 className="text-lg font-semibold mb-4">Configure Monthly Channels</h2>
      <p className="text-muted-foreground text-sm mb-4">
        Update the webhook URL for each monthly economy or special channel.
      </p>

      <Tabs defaultValue="economy">
        <TabsList>
          <TabsTrigger value="economy">Economy Channels</TabsTrigger>
          <TabsTrigger value="special">Special Channels</TabsTrigger>
        </TabsList>
        <TabsContent value="economy" className="space-y-4 mt-4">
          {economyChannels.length === 0 ? (
            <p className="text-muted-foreground text-sm">No economy channels configured.</p>
          ) : (
            economyChannels.map((ch) => (
              <DiscordChannelForm
                key={ch.name}
                channel={ch}
                prefixIcon="🌍"
                onSave={(name, url) => updateWebhook.mutateAsync({ channelName: name, webhookUrl: url })}
                isPending={updateWebhook.isPending}
              />
            ))
          )}
        </TabsContent>
        <TabsContent value="special" className="space-y-4 mt-4">
          {specialChannels.length === 0 ? (
            <p className="text-muted-foreground text-sm">No special channels configured.</p>
          ) : (
            specialChannels.map((ch) => (
              <DiscordChannelForm
                key={ch.name}
                channel={ch}
                prefixIcon="⭐"
                onSave={(name, url) => updateWebhook.mutateAsync({ channelName: name, webhookUrl: url })}
                isPending={updateWebhook.isPending}
              />
            ))
          )}
        </TabsContent>
      </Tabs>

      <Separator className="my-6" />

      <DiscordTestSection
        title="Test Monthly Routing"
        description="Enter a ticker to see which monthly channel it would use. Use Send test message to post a test to that channel."
        resolveTicker={resolve.mutateAsync}
        sendTestMessage={sendTest.mutateAsync}
        isResolvePending={resolve.isPending}
        isSendPending={sendTest.isPending}
      />
    </div>
  );
}
