// Daily Ranks — the small marks its tabs share.
import { ArrowDown, ArrowDownRight, ArrowRight, ArrowUp, ArrowUpRight } from "lucide-react";
import { READING_LABEL, readingOf, type Reading } from "@/lib/dailyRank";
import { cn } from "@/lib/utils";

const ICON: Record<Reading, typeof ArrowUp> = { up: ArrowUp, leanUp: ArrowUpRight, flat: ArrowRight, leanDown: ArrowDownRight, down: ArrowDown };
/** Up green, down red, flat grey: text colours that hold on both themes. */
export const READING_TEXT: Record<Reading, string> = {
  up: "text-emerald-700 dark:text-emerald-400", leanUp: "text-emerald-700 dark:text-emerald-400", flat: "text-muted-foreground",
  leanDown: "text-red-700 dark:text-red-400", down: "text-red-700 dark:text-red-400",
};
export const READING_FILL: Record<Reading, string> = { up: "bg-emerald-600", leanUp: "bg-emerald-600/45", flat: "bg-muted-foreground/30", leanDown: "bg-red-600/45", down: "bg-red-600" };
export const READINGS: Reading[] = ["up", "leanUp", "flat", "leanDown", "down"];

/** A stock on its own: arrow and word, or the arrow alone where a column is tight. */
export function ReadingBadge({ value, testId, className, iconOnly }: { value: number | null; testId?: string; className?: string; iconOnly?: boolean }) {
  if (value == null) return iconOnly ? null : <span className="text-muted-foreground" data-testid={testId}>—</span>;
  const r = readingOf(value), I = ICON[r];
  return (
    <span className={cn("relative inline-flex items-center gap-1 whitespace-nowrap", READING_TEXT[r], r === "up" || r === "down" ? "font-semibold" : "", className)} data-testid={testId} data-reading={r}>
      <I className="w-3 h-3 shrink-0" aria-hidden />{iconOnly ? <span className="sr-only">{READING_LABEL[r]}</span> : READING_LABEL[r]}
    </span>
  );
}

/** A −100…+100 value as a bar from the middle, with its number. */
export function CentreBar({ value, width = 64 }: { value: number | null; width?: number }) {
  if (value == null) return <span className="text-muted-foreground">—</span>;
  const half = width / 2, w = Math.max(1, (Math.min(100, Math.abs(value)) / 100) * half);
  return (
    <span className="inline-flex items-center gap-1.5">
      <span className="w-8 text-right tabular-nums">{value > 0 ? "+" : ""}{Math.round(value)}</span>
      <span className="relative inline-block h-2 rounded-sm bg-muted/60" style={{ width }} aria-hidden>
        <span className="absolute inset-y-0 w-px bg-border" style={{ left: half }} />
        <span className={cn("absolute inset-y-0", value >= 0 ? "rounded-r-sm bg-emerald-600/80" : "rounded-l-sm bg-red-600/80")} style={value >= 0 ? { left: half, width: w } : { left: half - w, width: w }} />
      </span>
    </span>
  );
}

/** Places moved since an earlier list: up is better. `was` null = no such list; undefined = it wasn't on it. */
export function MoveCell({ now, was }: { now: number; was: number | null | undefined }) {
  if (was === null) return <span className="text-muted-foreground" title="No list from then">—</span>;
  if (was === undefined) return <span className="text-muted-foreground text-[10px]" title="Not on that list">new</span>;
  const d = was - now;
  if (!d) return <span className="text-muted-foreground">·</span>;
  return <span className={cn("inline-flex items-center tabular-nums", d > 0 ? READING_TEXT.up : READING_TEXT.down)}>{d > 0 ? "▲" : "▼"}{Math.abs(d)}</span>;
}

/** How many stocks read up, flat or down, as one split bar. */
export function ReadingMix({ values }: { values: Array<number | null> }) {
  const read = values.filter((v): v is number => v != null);
  if (!read.length) return null;
  const n = Object.fromEntries(READINGS.map((r) => [r, read.filter((v) => readingOf(v) === r).length])) as Record<Reading, number>;
  return (
    <div className="space-y-1" data-testid="dr-mix">
      <div className="flex h-2 gap-0.5 w-full" aria-hidden>
        {READINGS.filter((r) => n[r]).map((r) => <span key={r} className={cn("h-full first:rounded-l-sm last:rounded-r-sm", READING_FILL[r])} style={{ flexGrow: n[r], flexBasis: 0 }} title={`${READING_LABEL[r]}: ${n[r]}`} />)}
      </div>
      <div className="flex gap-x-3 gap-y-0.5 flex-wrap text-[11px] text-muted-foreground">
        {READINGS.map((r) => <span key={r} className="inline-flex items-center gap-1"><span className={cn("inline-block w-2 h-2 rounded-sm", READING_FILL[r])} aria-hidden />{READING_LABEL[r]} <b className="text-foreground tabular-nums">{n[r]}</b></span>)}
      </div>
    </div>
  );
}
