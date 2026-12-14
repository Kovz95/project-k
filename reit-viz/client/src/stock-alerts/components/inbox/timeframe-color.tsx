// Viz's own (docs/inbox-timeframe-colors-plan.md): the timeframe's tag and dot in the Inbox.
// The colours themselves are in lib/timeframe-colors.ts.
import { cn } from "@/lib/utils";
import { timeframeColor } from "@/stock-alerts/lib/timeframe-colors";

/** The coloured "Hourly" / "Daily" … tag before a card's title. Nothing for a blank timeframe. */
export function TimeframeTag({ timeframe, className }: { timeframe: string; className?: string }) {
  if (!timeframe?.trim()) return null;
  const c = timeframeColor(timeframe);
  return (
    <span
      className={cn("inline-flex shrink-0 items-center rounded-md px-2 py-0.5 text-xs font-semibold capitalize", c.tag, className)}
      data-testid="inbox-tf-tag"
      data-timeframe={c.key || "other"}
    >
      {c.label}
    </span>
  );
}

/** A dot in the timeframe's colour. */
export function TimeframeDot({ timeframe, className }: { timeframe: string; className?: string }) {
  const c = timeframeColor(timeframe);
  return (
    <span
      aria-hidden
      className={cn("inline-block size-2 shrink-0 rounded-full", c.fill, className)}
      data-testid="inbox-tf-dot"
      data-timeframe={c.key || "other"}
    />
  );
}
