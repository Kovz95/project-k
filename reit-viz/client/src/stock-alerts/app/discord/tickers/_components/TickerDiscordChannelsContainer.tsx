// Ported from stockalert/apps/ui/web/app/discord/tickers/_components/TickerDiscordChannelsContainer.tsx by scripts/stock-alerts-port.mjs.
// Generated: edit the original (or the script), not this copy.
import { useTickerDiscordChannels } from "@/stock-alerts/lib/hooks/useDiscordTickers";
import { Skeleton } from "@/stock-alerts/components/ui/skeleton";
import { TickerChannelCreateForm } from "@/stock-alerts/app/discord/tickers/_components/TickerChannelCreateForm";
import { TickerChannelListCard } from "@/stock-alerts/app/discord/tickers/_components/TickerChannelListCard";

export function TickerDiscordChannelsContainer() {
  const { data: channels, isLoading, error } = useTickerDiscordChannels();

  return (
    <div className="space-y-8 px-4 lg:px-6 py-6">
      <div>
        <h1 className="text-2xl font-semibold">Ticker Discord Channels</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Create ticker-keyed Discord channels. Any alert whose ticker — or, for
          ratio alerts, whose pair — is in a channel&apos;s list is routed to its
          webhook, in addition to the industry, portfolio, and condition channels.
        </p>
      </div>

      <TickerChannelCreateForm />

      <div className="space-y-4">
        <h2 className="text-lg font-medium">Existing channels</h2>

        {isLoading && (
          <div className="space-y-3">
            <Skeleton className="h-36 w-full" />
            <Skeleton className="h-36 w-full" />
          </div>
        )}

        {error && (
          <div className="rounded-lg border border-destructive/50 bg-destructive/10 p-4">
            <p className="text-sm text-destructive">{(error as Error).message}</p>
          </div>
        )}

        {!isLoading && !error && channels && channels.length === 0 && (
          <p className="text-sm text-muted-foreground">
            No ticker channels yet — create one above.
          </p>
        )}

        {!isLoading && !error && channels && channels.length > 0 && (
          <div className="grid gap-4">
            {channels.map((ch) => (
              <TickerChannelListCard key={ch.name} channel={ch} />
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
