// Push notification settings for this device (docs/phone-app-plan.md §5): turn
// on (permission + subscription), which channels, failed/skipped jobs, a test
// send, turn off, and the other devices signed up. On the phone app's More
// page; viz-owned (data-viz-only).
import * as React from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { BellOffIcon, BellRingIcon, Loader2, SendIcon, Trash2Icon } from "lucide-react";
import { Button } from "@/stock-alerts/components/ui/button";
import { Checkbox } from "@/stock-alerts/components/ui/checkbox";
import { Label } from "@/stock-alerts/components/ui/label";
import { useInboxChannels } from "@/stock-alerts/lib/hooks/useInbox";
import { groupChannels } from "@/stock-alerts/components/inbox/channel-groups";
import { ChannelDot } from "@/stock-alerts/components/inbox/channel-color";
import { formatRelative } from "@/stock-alerts/lib/inbox-format";
import { deviceTimeZone } from "@/lib/timeZone";
import { cn } from "@/lib/utils";
import {
  getPushStatus,
  removePushDevice,
  sendTestPush,
  subscribePush,
  updatePushDevice,
  type PushStatusData,
} from "./push-actions";
import {
  currentSubscription,
  deviceName,
  notificationPermission,
  pushSupport,
  subscribeThisDevice,
  subscriptionJson,
} from "./push-client";

const statusKey = (endpoint: string) => ["stock-alerts", "push-status", endpoint] as const;

function errorText(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

export function PushSettings() {
  const queryClient = useQueryClient();
  const support = React.useMemo(pushSupport, []);
  const ids = React.useId();
  // This browser's subscription: undefined while looking, null without one.
  const [endpoint, setEndpoint] = React.useState<string | null | undefined>(undefined);
  const [busy, setBusy] = React.useState<"" | "on" | "off" | "test" | "save">("");
  const channelsQ = useInboxChannels();

  React.useEffect(() => {
    let live = true;
    currentSubscription()
      .then((s) => live && setEndpoint(s?.endpoint ?? null))
      .catch(() => live && setEndpoint(null));
    return () => {
      live = false;
    };
  }, []);

  const statusQ = useQuery({
    queryKey: statusKey(endpoint ?? ""),
    queryFn: () => getPushStatus(endpoint ?? ""),
    enabled: endpoint !== undefined,
  });
  const status = statusQ.data;
  const me = status?.devices.find((d) => d.isThis) ?? null;
  const others = status?.devices.filter((d) => !d.isThis) ?? [];

  const put = (ep: string, data: PushStatusData) => queryClient.setQueryData(statusKey(ep), data);

  async function turnOn() {
    const key = status?.publicKey;
    if (!key) return;
    setBusy("on");
    try {
      // The permission prompt first, straight from the tap (iOS needs that).
      const sub = subscriptionJson(await subscribeThisDevice(key));
      const timeZone = deviceTimeZone();
      put(sub.endpoint, await subscribePush({ subscription: sub, name: deviceName(), timeZone }));
      setEndpoint(sub.endpoint);
      toast.success("Notifications are on for this device.");
    } catch (e) {
      toast.error("Couldn't turn notifications on", { description: errorText(e) });
    } finally {
      setBusy("");
    }
  }

  async function turnOff() {
    if (!me || !endpoint) return;
    setBusy("off");
    try {
      const sub = await currentSubscription();
      await sub?.unsubscribe().catch(() => false);
      put("", await removePushDevice(me.id, ""));
      setEndpoint(null);
      toast.success("Notifications are off for this device.");
    } catch (e) {
      toast.error("Couldn't turn notifications off", { description: errorText(e) });
    } finally {
      setBusy("");
    }
  }

  async function test() {
    if (!endpoint) return;
    setBusy("test");
    try {
      const res = await sendTestPush(endpoint);
      if (res.ok) toast.success("Sent. It should arrive within a few seconds.");
      else toast.error("The test didn't go through", { description: res.error });
      void statusQ.refetch();
    } catch (e) {
      toast.error("The test didn't go through", { description: errorText(e) });
    } finally {
      setBusy("");
    }
  }

  async function save(change: { channels?: string[] | null; systemAlerts?: boolean }) {
    if (!endpoint) return;
    setBusy("save");
    try {
      put(endpoint, await updatePushDevice(endpoint, change));
    } catch (e) {
      toast.error("Couldn't save", { description: errorText(e) });
    } finally {
      setBusy("");
    }
  }

  async function removeOther(id: string) {
    try {
      put(endpoint ?? "", await removePushDevice(id, endpoint ?? ""));
    } catch (e) {
      toast.error("Couldn't remove it", { description: errorText(e) });
    }
  }

  const channels = channelsQ.data?.channels ?? [];
  const picked = new Set(me?.channels ?? []);
  const unmutedIds = channels.filter((c) => !c.muted).map((c) => c.id);

  function togglePicked(id: string, on: boolean) {
    const next = new Set(picked);
    if (on) next.add(id);
    else next.delete(id);
    void save({ channels: [...next] });
  }

  const permission = notificationPermission();

  return (
    <section className="space-y-4" data-testid="push-settings" data-viz-only>
      <div className="space-y-1">
        <h2 className="text-base font-semibold">Notifications on this device</h2>
        <p className="text-sm text-muted-foreground">
          A notification for each new alert, even with the app closed. Each phone or browser is signed up on its own.
        </p>
      </div>

      {support === "needs-install" && (
        <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-sm" data-testid="push-needs-install">
          iPhone sends notifications only to apps on the Home Screen. In Safari, tap <strong>Share</strong>, then{" "}
          <strong>Add to Home Screen</strong>, then open <strong>Stock Alerts</strong> from the Home Screen and turn them
          on there.
        </div>
      )}
      {support === "unsupported" && (
        <p className="text-sm text-muted-foreground" data-testid="push-unsupported">
          This browser can&apos;t receive push notifications.
        </p>
      )}

      {support === "ok" && (endpoint === undefined || statusQ.isPending) && (
        <div className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="size-4 animate-spin" /> Checking…
        </div>
      )}
      {support === "ok" && statusQ.isError && (
        <p className="text-sm text-destructive">Couldn&apos;t load the notification settings: {errorText(statusQ.error)}</p>
      )}

      {support === "ok" && status && !me && (
        <div className="space-y-2">
          <Button onClick={turnOn} disabled={busy !== "" || permission === "denied"} data-testid="push-turn-on">
            {busy === "on" ? <Loader2 className="animate-spin" /> : <BellRingIcon />}
            Turn on notifications
          </Button>
          {permission === "denied" && (
            <p className="text-xs text-destructive">
              Notifications are blocked for this app. Allow them in Settings → Notifications → Stock Alerts, then come back.
            </p>
          )}
        </div>
      )}

      {support === "ok" && status && me && (
        <div className="space-y-4" data-testid="push-on">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-500/15 px-2.5 py-1 text-xs font-medium text-emerald-600 dark:text-emerald-400">
              <BellRingIcon className="size-3.5" /> On
            </span>
            <Button size="sm" variant="outline" onClick={test} disabled={busy !== ""} data-testid="push-test">
              {busy === "test" ? <Loader2 className="animate-spin" /> : <SendIcon />}
              Send a test
            </Button>
            <Button size="sm" variant="ghost" onClick={turnOff} disabled={busy !== ""} data-testid="push-turn-off">
              <BellOffIcon />
              Turn off
            </Button>
          </div>
          <p className="text-xs text-muted-foreground">
            {me.lastSentAt ? `Last sent ${formatRelative(me.lastSentAt)}.` : "Nothing sent yet."}
            {me.lastError && <span className="text-destructive"> Last error: {me.lastError}</span>}
            {!status.sending && " This server stores the sign-up but doesn't send (a test server)."}
          </p>

          <fieldset className="space-y-2" disabled={busy !== ""}>
            <legend className="mb-1 text-sm font-medium">Which alerts</legend>
            <label className="flex items-start gap-2.5 text-sm">
              <input
                type="radio"
                name={`${ids}-scope`}
                className="mt-1 accent-primary"
                checked={me.channels === null}
                onChange={() => void save({ channels: null })}
                data-testid="push-scope-all"
              />
              <span>
                Every channel that isn&apos;t muted
                <span className="block text-xs text-muted-foreground">The same alerts that pop up in the app.</span>
              </span>
            </label>
            <label className="flex items-start gap-2.5 text-sm">
              <input
                type="radio"
                name={`${ids}-scope`}
                className="mt-1 accent-primary"
                checked={me.channels !== null}
                onChange={() => void save({ channels: unmutedIds })}
                data-testid="push-scope-pick"
              />
              <span>Only the channels I pick</span>
            </label>
            {me.channels !== null && (
              <div className="ml-6 space-y-3 rounded-lg border border-border p-3" data-testid="push-channel-list">
                {channels.length === 0 && <p className="text-xs text-muted-foreground">No channels yet.</p>}
                {groupChannels(channels).map((g) => (
                  <div key={g.category || "-"} className="space-y-1.5">
                    <p className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">{g.label}</p>
                    {g.channels.map((c) => (
                      <div key={c.id} className="flex items-center gap-2.5">
                        <Checkbox
                          id={`${ids}-ch-${c.id}`}
                          checked={picked.has(c.id)}
                          onCheckedChange={(v) => togglePicked(c.id, v === true)}
                        />
                        <Label htmlFor={`${ids}-ch-${c.id}`} className={cn("flex items-center gap-1.5 text-sm", c.muted && "text-muted-foreground")}>
                          <ChannelDot color={c.color} />
                          {c.name}
                          {c.muted && " (muted: never notifies)"}
                        </Label>
                      </div>
                    ))}
                  </div>
                ))}
              </div>
            )}
          </fieldset>

          <div className="flex items-start gap-2.5">
            <Checkbox
              id={`${ids}-system`}
              checked={me.systemAlerts}
              disabled={busy !== ""}
              onCheckedChange={(v) => void save({ systemAlerts: v === true })}
              className="mt-0.5"
              data-testid="push-system"
            />
            <div className="space-y-0.5">
              <Label htmlFor={`${ids}-system`} className="text-sm font-medium">
                Failed and skipped jobs
              </Label>
              <p className="text-xs text-muted-foreground">When a scheduler run fails or is skipped. Routine status never notifies.</p>
            </div>
          </div>
        </div>
      )}

      {others.length > 0 && (
        <div className="space-y-2 border-t border-border pt-3" data-testid="push-other-devices">
          <p className="text-sm font-medium">Other devices signed up</p>
          <ul className="space-y-1.5">
            {others.map((d) => (
              <li key={d.id} className="flex items-center justify-between gap-3 text-sm">
                <span className="min-w-0">
                  <span className="block truncate">{d.name}</span>
                  <span className="block text-xs text-muted-foreground">
                    {d.lastSentAt ? `last sent ${formatRelative(d.lastSentAt)}` : `since ${formatRelative(d.createdAt)}`}
                    {d.lastError && <span className="text-destructive"> · {d.lastError}</span>}
                  </span>
                </span>
                <Button size="icon-sm" variant="ghost" onClick={() => void removeOther(d.id)} aria-label={`Remove ${d.name}`} title="Remove">
                  <Trash2Icon />
                </Button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
