// Discord on/off (viz-owned): two switches at the top of every Discord page,
// for triggered alerts and for job status messages, and an "alerts off" note
// on the sidebar's Discord group, so it's never off by surprise. The worker
// checks the switches before each send (stockalert/discord/delivery.go); the
// in-app inbox stores every alert either way.
import type { ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { AlertTriangle } from "lucide-react";
import { Switch } from "@/components/ui/switch";
import { cn } from "@/lib/utils";
import Link from "@/stock-alerts/lib/nav";
import { getDiscordDelivery, setDiscordDelivery, type DiscordDeliveryData } from "./discord-delivery-actions";

const KEY = ["discord-delivery"] as const;

export function useDiscordDelivery() {
  return useQuery({ queryKey: KEY, queryFn: () => getDiscordDelivery(), staleTime: 30_000 });
}

type Change = { alertsEnabled?: boolean; statusEnabled?: boolean };

function useSetDiscordDelivery() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (change: Change) => setDiscordDelivery(change),
    onSuccess: (data: DiscordDeliveryData, change: Change) => {
      qc.setQueryData(KEY, data);
      if (change.alertsEnabled !== undefined) {
        toast.success(data.alertsEnabled ? "Alerts go to Discord again." : "Alerts no longer go to Discord. They're still saved to the Inbox.");
      } else {
        toast.success(data.statusEnabled ? "Job status messages go to Discord again." : "Job status messages no longer go to Discord.");
      }
    },
    onError: (e: Error) => toast.error(`Couldn't change it: ${e.message}`),
  });
}

function Row(props: {
  id: string;
  label: string;
  on: boolean;
  onText: string;
  offText: ReactNode;
  disabled: boolean;
  onChange: (v: boolean) => void;
}) {
  return (
    <div className="flex items-start gap-3">
      <Switch
        id={props.id}
        checked={props.on}
        disabled={props.disabled}
        onCheckedChange={props.onChange}
        aria-label={`${props.label} to Discord`}
        data-testid={props.id}
      />
      <label htmlFor={props.id} className="min-w-0 cursor-pointer text-sm">
        <span className="font-medium">{props.label}</span>
        <span className="text-muted-foreground"> · {props.on ? "On" : "Off"}</span>
        <span className="block text-xs text-muted-foreground">{props.on ? props.onText : props.offText}</span>
      </label>
    </div>
  );
}

/** The switches, shown above each Discord page (shell/StockAlertsSection.tsx). */
export function DiscordDeliveryBar() {
  const { data, isLoading, error } = useDiscordDelivery();
  const set = useSetDiscordDelivery();
  const busy = isLoading || set.isPending || !data;
  const alertsOff = data ? !data.alertsEnabled : false;

  return (
    <div className="px-4 pt-6 lg:px-6" data-viz-only>
      <section
        className={cn(
          "max-w-4xl rounded-lg border p-4",
          alertsOff ? "border-amber-500/50 bg-amber-500/5" : "border-border bg-card",
        )}
        data-testid="discord-delivery"
        data-alerts={data ? String(data.alertsEnabled) : undefined}
        data-status={data ? String(data.statusEnabled) : undefined}
      >
        <h2 className="mb-3 text-sm font-semibold">Send to Discord</h2>
        {error ? (
          <p className="text-xs text-destructive">Couldn't load the Discord switches: {(error as Error).message}</p>
        ) : (
          <div className="grid gap-3 sm:grid-cols-2">
            <Row
              id="discord-delivery-alerts"
              label="Alerts"
              on={data?.alertsEnabled ?? true}
              disabled={busy}
              onText="Triggered alerts are posted to the channels set up on these pages."
              offText={
                <>
                  Not posted to Discord. Every alert is still saved to the{" "}
                  <Link href="/inbox" className="text-primary underline">
                    Inbox
                  </Link>
                  .
                </>
              }
              onChange={(v) => set.mutate({ alertsEnabled: v })}
            />
            <Row
              id="discord-delivery-status"
              label="Job status"
              on={data?.statusEnabled ?? true}
              disabled={busy}
              onText="Run started, complete, skipped and failed messages go to the status webhooks."
              offText={
                <>
                  Not posted to Discord. To see them in the app, add a System channel under{" "}
                  <Link href="/inbox/channels" className="text-primary underline">
                    In-App Channels
                  </Link>
                  .
                </>
              }
              onChange={(v) => set.mutate({ statusEnabled: v })}
            />
          </div>
        )}
        {data && !data.serverSendEnabled && (
          <p className="mt-3 flex items-start gap-1.5 text-xs text-amber-600 dark:text-amber-400" data-testid="discord-delivery-server-off">
            <AlertTriangle className="mt-px h-3.5 w-3.5 flex-shrink-0" />
            Discord sending is also off on the server (DISCORD_SEND_ENABLED), so nothing reaches Discord whatever these say.
          </p>
        )}
        <p className="mt-3 text-[11px] text-muted-foreground">
          A change applies within about 15 seconds, including a run that's already going. Test buttons on these pages
          still send.
        </p>
      </section>
    </div>
  );
}

/** "alerts off" beside the sidebar's Discord heading while alerts don't go to Discord. */
export function DiscordOffNote() {
  const { data } = useDiscordDelivery();
  if (!data || (data.alertsEnabled && data.serverSendEnabled)) return null;
  return (
    <span
      className="ml-1.5 rounded bg-amber-500/15 px-1 py-px text-[9px] font-medium normal-case tracking-normal text-amber-600 dark:text-amber-400"
      title="Triggered alerts aren't posted to Discord. They're still saved to the Inbox."
      data-testid="discord-off-note"
      data-viz-only
    >
      alerts off
    </span>
  );
}
