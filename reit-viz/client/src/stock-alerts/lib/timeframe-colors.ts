// Viz's own (docs/inbox-timeframe-colors-plan.md): each alert timeframe's colour in the Inbox.
// Plain data, no JSX: viz's server reads the emoji through lib/inbox-ping.ts for phone pushes.
// The components are in components/inbox/timeframe-color.tsx.
import { parseTimeframe } from "@/stock-alerts/lib/inbox-format";

export type TimeframeKey = "hourly" | "daily" | "weekly" | "monthly";

export type TimeframeColor = {
  /** "hourly" … "monthly", or "" for a blank or unknown timeframe. */
  key: TimeframeKey | "";
  label: string;
  /** The tag before a card's title: fill and text, light and dark. */
  tag: string;
  /** The card's stripe and the dots (filter, condition groups, toasts). */
  fill: string;
  /** For text-only places: phone and desktop notification titles. */
  emoji: string;
};

/**
 * The four colours. Hues far apart rather than a scale, and none of them red
 * (errors) or amber (warnings, the star). Class names are spelled out in full
 * so Tailwind generates them. The tags follow viz's chip rule for light mode
 * (docs/light-mode-plan.md: light remaps shades 50-400 darker, so a tint takes
 * an 800 text there and a 300 one in dark).
 */
export const TIMEFRAME_COLORS: Record<TimeframeKey, TimeframeColor> = {
  hourly: {
    key: "hourly",
    label: "Hourly",
    tag: "bg-sky-500/15 text-sky-800 dark:text-sky-300",
    fill: "bg-sky-500",
    emoji: "\u{1F535}", // blue circle
  },
  daily: {
    key: "daily",
    label: "Daily",
    tag: "bg-emerald-500/15 text-emerald-800 dark:text-emerald-300",
    fill: "bg-emerald-500",
    emoji: "\u{1F7E2}", // green circle
  },
  weekly: {
    key: "weekly",
    label: "Weekly",
    tag: "bg-violet-500/15 text-violet-800 dark:text-violet-300",
    fill: "bg-violet-500",
    emoji: "\u{1F7E3}", // purple circle
  },
  monthly: {
    key: "monthly",
    label: "Monthly",
    tag: "bg-orange-500/15 text-orange-800 dark:text-orange-300",
    fill: "bg-orange-500",
    emoji: "\u{1F7E0}", // orange circle
  },
};

const NEUTRAL = { tag: "bg-muted text-muted-foreground", fill: "bg-border", emoji: "" };

/** A timeframe in any spelling parseTimeframe knows ("1h", "1wk", "daily"…); grey with its own text otherwise. */
export function timeframeColor(tf: string | null | undefined): TimeframeColor {
  const parsed = parseTimeframe(tf ?? "");
  const known = (TIMEFRAME_COLORS as Record<string, TimeframeColor | undefined>)[parsed.key];
  if (known) return known;
  return { key: "", label: parsed.label, ...NEUTRAL };
}

/** The one known timeframe a set of alerts shares ("hourly" …), else "" (none, mixed or unknown). */
export function sharedTimeframe(timeframes: (string | null | undefined)[]): TimeframeKey | "" {
  if (timeframes.length === 0) return "";
  const first = timeframeColor(timeframes[0]).key;
  if (!first) return "";
  return timeframes.every((tf) => timeframeColor(tf).key === first) ? first : "";
}
