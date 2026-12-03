// Ported from stockalert/apps/ui/web/app/inbox/_components/InboxChannelList.tsx by scripts/stock-alerts-port.mjs.
// Generated: edit the original (or the script), not this copy.
import Link from "@/stock-alerts/lib/nav";
import { BellOffIcon, InboxIcon, Settings2Icon, StarIcon } from "lucide-react";
import { Skeleton } from "@/stock-alerts/components/ui/skeleton";
import { cn } from "@/lib/utils";
import { ChannelDot } from "@/stock-alerts/components/inbox/channel-color";
import { groupChannels } from "@/stock-alerts/components/inbox/channel-groups";
import type { InboxChannelsData } from "@/stock-alerts/actions/inbox-actions";

function UnreadBadge({ count, muted }: { count: number; muted?: boolean }) {
  if (count <= 0) return null;
  return (
    <span
      className={cn(
        "ml-auto min-w-5 rounded-full px-1.5 text-center text-xs font-medium tabular-nums",
        muted ? "bg-muted-foreground/15 text-muted-foreground" : "bg-primary text-primary-foreground"
      )}
    >
      {count > 999 ? "999+" : count}
    </span>
  );
}

const rowClass = (active: boolean) =>
  cn(
    "flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm hover:bg-muted",
    active && "bg-muted font-medium"
  );

/** The Starred view's key in the channel list (channels are UUIDs). */
export const STARRED_VIEW = "starred";

export function InboxChannelList({
  data,
  isLoading,
  selected,
  onSelect,
}: {
  data: InboxChannelsData | undefined;
  isLoading: boolean;
  selected: string; // "" = All alerts, STARRED_VIEW, or a channel id
  onSelect: (view: string) => void;
}) {
  const channels = data?.channels ?? [];
  return (
    <nav aria-label="Inbox channels" className="space-y-4">
      <div className="space-y-0.5">
        <button
          type="button"
          className={rowClass(selected === "")}
          onClick={() => onSelect("")}
          aria-current={selected === "" ? "page" : undefined}
        >
          <InboxIcon className="size-4 text-muted-foreground" />
          <span>All alerts</span>
          <UnreadBadge count={data?.allUnreadCount ?? 0} />
        </button>
        <button
          type="button"
          className={rowClass(selected === STARRED_VIEW)}
          onClick={() => onSelect(STARRED_VIEW)}
          aria-current={selected === STARRED_VIEW ? "page" : undefined}
        >
          <StarIcon className="size-4 text-muted-foreground" />
          <span>Starred</span>
          {(data?.starredCount ?? 0) > 0 && (
            <span className="ml-auto text-xs text-muted-foreground tabular-nums">{data?.starredCount}</span>
          )}
        </button>
      </div>

      {isLoading && (
        <div className="space-y-2">
          <Skeleton className="h-7 w-full" />
          <Skeleton className="h-7 w-full" />
          <Skeleton className="h-7 w-full" />
        </div>
      )}

      {!isLoading && channels.length === 0 && (
        <p className="rounded-md border border-dashed border-border p-3 text-xs text-muted-foreground">
          No channels yet. Every alert is listed under All alerts; create channels or import your Discord setup to
          sort them.
        </p>
      )}

      {groupChannels(channels).map((g) => (
        <div key={g.category || "__uncat"} className="space-y-0.5">
          <p className="px-2 text-xs font-medium uppercase tracking-wide text-muted-foreground">{g.label}</p>
          {g.channels.map((ch) => (
            <button
              key={ch.id}
              type="button"
              className={rowClass(selected === ch.id)}
              onClick={() => onSelect(ch.id)}
              aria-current={selected === ch.id ? "page" : undefined}
              title={ch.description || undefined}
            >
              <ChannelDot color={ch.color} />
              <span className={cn("truncate", !ch.enabled && "text-muted-foreground line-through")}>{ch.name}</span>
              {ch.muted && <BellOffIcon className="size-3.5 shrink-0 text-muted-foreground" aria-label="muted" />}
              <UnreadBadge count={ch.unreadCount} muted={ch.muted} />
            </button>
          ))}
        </div>
      ))}

      <Link href="/inbox/channels" className={cn(rowClass(false), "text-muted-foreground")}>
        <Settings2Icon className="size-4" />
        Manage channels
      </Link>
    </nav>
  );
}
