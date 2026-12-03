"use client";

import { cn } from "@/lib/utils";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import type { InboxChannelData } from "@/actions/inbox-actions";

/**
 * Channel accent colors. The server accepts any palette name or hex color;
 * the UI offers these. Class names are spelled out in full so Tailwind
 * generates them.
 */
export const CHANNEL_COLORS: { value: string; label: string; dot: string }[] = [
  { value: "", label: "None", dot: "bg-muted-foreground/40" },
  { value: "slate", label: "Slate", dot: "bg-slate-500" },
  { value: "red", label: "Red", dot: "bg-red-500" },
  { value: "orange", label: "Orange", dot: "bg-orange-500" },
  { value: "amber", label: "Amber", dot: "bg-amber-500" },
  { value: "green", label: "Green", dot: "bg-green-500" },
  { value: "emerald", label: "Emerald", dot: "bg-emerald-500" },
  { value: "teal", label: "Teal", dot: "bg-teal-500" },
  { value: "sky", label: "Sky", dot: "bg-sky-500" },
  { value: "blue", label: "Blue", dot: "bg-blue-500" },
  { value: "violet", label: "Violet", dot: "bg-violet-500" },
  { value: "pink", label: "Pink", dot: "bg-pink-500" },
];

export function ChannelDot({ color, className }: { color: string; className?: string }) {
  const known = CHANNEL_COLORS.find((c) => c.value === color);
  const hex = !known && /^#[0-9a-fA-F]{3,6}$/.test(color) ? color : undefined;
  return (
    <span
      aria-hidden
      className={cn("inline-block size-2.5 shrink-0 rounded-full", known?.dot ?? (hex ? "" : CHANNEL_COLORS[0].dot), className)}
      style={hex ? { backgroundColor: hex } : undefined}
    />
  );
}

export function ColorPicker({
  value,
  onChange,
  disabled,
}: {
  value: string;
  onChange: (color: string) => void;
  disabled?: boolean;
}) {
  return (
    <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label="Channel color">
      {CHANNEL_COLORS.map((c) => (
        <button
          key={c.value || "none"}
          type="button"
          role="radio"
          aria-checked={value === c.value}
          title={c.label}
          disabled={disabled}
          onClick={() => onChange(c.value)}
          className={cn(
            "flex size-6 items-center justify-center rounded-md border border-border",
            value === c.value ? "ring-2 ring-ring ring-offset-1 ring-offset-background" : "hover:bg-muted"
          )}
        >
          <ChannelDot color={c.value} className="size-3" />
        </button>
      ))}
    </div>
  );
}

export const UNCATEGORIZED = "Uncategorized";

/** Channels grouped by category (alphabetical, uncategorized last), each
 *  group in position order. */
export function groupChannels(channels: InboxChannelData[]) {
  const groups = new Map<string, InboxChannelData[]>();
  for (const ch of channels) {
    const key = ch.category || "";
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(ch);
  }
  return [...groups.entries()]
    .sort(([a], [b]) => (a === "" ? 1 : b === "" ? -1 : a.localeCompare(b)))
    .map(([category, chs]) => ({
      category,
      label: category || UNCATEGORIZED,
      channels: [...chs].sort((x, y) => x.position - y.position || x.name.localeCompare(y.name)),
    }));
}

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
