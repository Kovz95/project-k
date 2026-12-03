// Ported from stockalert/apps/ui/web/app/inbox/channels/_components/channel-ui.tsx by scripts/stock-alerts-port.mjs.
// Generated: edit the original (or the script), not this copy.
import { cn } from "@/lib/utils";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from "@/stock-alerts/components/ui/select";
import { ChannelDot } from "@/stock-alerts/components/inbox/channel-color";
import { groupChannels } from "@/stock-alerts/components/inbox/channel-groups";
import type { InboxChannelData } from "@/stock-alerts/actions/inbox-actions";

// The color helpers are shared with the /inbox page.
export { CHANNEL_COLORS, ChannelDot, ColorPicker } from "@/stock-alerts/components/inbox/channel-color";

export { UNCATEGORIZED, groupChannels } from "@/stock-alerts/components/inbox/channel-groups";

/** Radix Select can't hold an empty value, so "no channel" uses a sentinel. */
export const NO_CHANNEL = "__none__";

export function ChannelSelect({
  channels,
  value,
  onChange,
  placeholder = "Choose a channel",
  noneLabel,
  disabled,
  className,
  size,
}: {
  channels: InboxChannelData[];
  value: string;
  onChange: (channelId: string) => void;
  placeholder?: string;
  /** Offer a "none" entry with this label; choosing it calls onChange(""). */
  noneLabel?: string;
  disabled?: boolean;
  className?: string;
  size?: "sm" | "default";
}) {
  const groups = groupChannels(channels);
  return (
    <Select
      value={value || (noneLabel ? NO_CHANNEL : "")}
      onValueChange={(v) => onChange(v === NO_CHANNEL ? "" : v)}
      disabled={disabled}
    >
      <SelectTrigger size={size} className={cn("w-full min-w-40", className)}>
        <SelectValue placeholder={placeholder} />
      </SelectTrigger>
      <SelectContent>
        {noneLabel && (
          <SelectItem value={NO_CHANNEL}>
            <span className="text-muted-foreground">{noneLabel}</span>
          </SelectItem>
        )}
        {groups.map((g) => (
          <SelectGroup key={g.category || "__uncat"}>
            <SelectLabel>{g.label}</SelectLabel>
            {g.channels.map((ch) => (
              <SelectItem key={ch.id} value={ch.id}>
                <span className="flex items-center gap-2">
                  <ChannelDot color={ch.color} />
                  <span className={cn(!ch.enabled && "text-muted-foreground line-through")}>{ch.name}</span>
                </span>
              </SelectItem>
            ))}
          </SelectGroup>
        ))}
      </SelectContent>
    </Select>
  );
}

export function timeframesLabel(timeframes: string[]): string {
  return timeframes.length === 0 ? "all timeframes" : timeframes.join(", ");
}

/** The server's empty-means-all convention, from a set of checkboxes. */
export function normalizeTimeframes(selected: string[]): string[] {
  return selected.length === 4 ? [] : selected;
}

export function EmptyState({ children }: { children: React.ReactNode }) {
  return <p className="rounded-lg border border-dashed border-border p-6 text-center text-sm text-muted-foreground">{children}</p>;
}

export function ErrorState({ error }: { error: unknown }) {
  return (
    <div className="rounded-lg border border-destructive/50 bg-destructive/10 p-4">
      <p className="text-sm text-destructive">{error instanceof Error ? error.message : String(error)}</p>
    </div>
  );
}
