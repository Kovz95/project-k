// Ported from stockalert/apps/ui/web/app/discord/page.tsx by scripts/stock-alerts-port.mjs.
// Generated: edit the original (or the script), not this copy.
import { Suspense, useState } from "react";
import { useSearchParams } from "@/stock-alerts/lib/nav";
import {
  useDiscordConfig,
  useUpdateChannelWebhook,
  useResolveChannelForTicker,
  useSendTestMessage,
  useCopyWebhooks,
  type DiscordTimeframe,
} from "@/stock-alerts/lib/hooks/useDiscord";
import { DiscordMetrics, DiscordChannelForm, DiscordTestSection } from "@/stock-alerts/app/discord/_components";
import { Button } from "@/stock-alerts/components/ui/button";
import { Separator } from "@/stock-alerts/components/ui/separator";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/stock-alerts/components/ui/tabs";
import { toast } from "sonner";

const TIMEFRAMES: { value: DiscordTimeframe; label: string }[] = [
  { value: "hourly", label: "Hourly" },
  { value: "daily", label: "Daily" },
  { value: "weekly", label: "Weekly" },
  { value: "monthly", label: "Monthly" },
];
const TF_VALUES = new Set<DiscordTimeframe>(TIMEFRAMES.map((t) => t.value));

const SPECIAL_CHANNELS = new Set([
  "ETFs",
  "Pairs",
  "General",
  "Futures",
  "Failed_Price_Updates",
]);

function DiscordManager() {
  const params = useSearchParams();
  const initial = params.get("tf") as DiscordTimeframe | null;
  const [tf, setTf] = useState<DiscordTimeframe>(
    initial && TF_VALUES.has(initial) ? initial : "hourly"
  );
  const label = TIMEFRAMES.find((t) => t.value === tf)?.label ?? "Hourly";

  const { data: config, isLoading, error } = useDiscordConfig(tf);
  const updateWebhook = useUpdateChannelWebhook(tf);
  const resolve = useResolveChannelForTicker(tf);
  const sendTest = useSendTestMessage(tf);
  const copy = useCopyWebhooks(tf);

  const copyLabel = tf === "hourly" ? "Copy Daily Webhooks → Hourly" : `Copy Base Webhooks → ${label}`;
  const copyHint =
    tf === "hourly"
      ? "Populate hourly channels using existing daily webhook URLs."
      : `Populate ${label.toLowerCase()} channels using the base webhook URLs.`;

  async function handleCopy() {
    const result = await copy.mutateAsync();
    if (result.success) {
      toast.success(`Copied webhooks into ${label.toLowerCase()} configuration.`);
    } else {
      toast.error(result.errorMessage ?? "Failed to copy.");
    }
  }

  const economyChannels = config
    ? config.channels.filter((ch) => !SPECIAL_CHANNELS.has(ch.name))
    : [];
  const specialChannels = config
    ? config.channels.filter((ch) => SPECIAL_CHANNELS.has(ch.name))
    : [];

  return (
    <div className="p-8 max-w-4xl">
      <h1 className="text-2xl font-bold mb-2">Discord Channel Management</h1>
      <p className="text-muted-foreground mb-6">
        Route triggered alerts to Discord by economy and special channel. Pick a
        timeframe, then set the webhook for each channel at that cadence.
      </p>

      <Tabs value={tf} onValueChange={(v) => setTf(v as DiscordTimeframe)}>
        <TabsList>
          {TIMEFRAMES.map((t) => (
            <TabsTrigger key={t.value} value={t.value}>
              {t.label}
            </TabsTrigger>
          ))}
        </TabsList>
      </Tabs>

      <div className="mt-6">
        {isLoading ? (
          <p className="text-muted-foreground">Loading {label.toLowerCase()} Discord config…</p>
        ) : error ? (
          <p className="text-destructive">Error loading config: {error.message}</p>
        ) : !config ? (
          <p className="text-muted-foreground">No config loaded.</p>
        ) : (
          <>
            <DiscordMetrics config={config} routingLabel={`${label} Routing`} />

            <div className="mt-4">
              <Button variant="outline" onClick={handleCopy} disabled={copy.isPending}>
                {copy.isPending ? "Copying…" : copyLabel}
              </Button>
              <span className="ml-2 text-xs text-muted-foreground">{copyHint}</span>
            </div>

            <Separator className="my-6" />

            <h2 className="text-lg font-semibold mb-4">Configure {label} Channels</h2>
            <p className="text-muted-foreground text-sm mb-4">
              Update the webhook URL for each {label.toLowerCase()} economy or special channel.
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
              title={`Test ${label} Routing`}
              description={`Enter a ticker to see which ${label.toLowerCase()} channel it would use. Use Send test message to post a test to that channel.`}
              resolveTicker={resolve.mutateAsync}
              sendTestMessage={sendTest.mutateAsync}
              isResolvePending={resolve.isPending}
              isSendPending={sendTest.isPending}
            />
          </>
        )}
      </div>
    </div>
  );
}

export default function DiscordPage() {
  return (
    <Suspense fallback={<div className="p-8 text-muted-foreground">Loading…</div>}>
      <DiscordManager />
    </Suspense>
  );
}
