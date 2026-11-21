// Share of a table's live windows moving the expected way vs against it, so far.
// Fed by liveTrack (seasonal windows) or a course's `against` flag (regime spells /
// name-ranked tables). Counts the rows the table currently shows (after its filters).
import { Loader2 } from "lucide-react";
import type { LiveTrack } from "@/lib/seasonalWindows";

export interface LiveTallyCounts { with: number; against: number; flat: number }

export function tallyLive(tracks: Iterable<LiveTrack | undefined>): LiveTallyCounts {
  const t: LiveTallyCounts = { with: 0, against: 0, flat: 0 };
  for (const k of tracks) {
    if (k === "with") t.with++;
    else if (k === "against") t.against++;
    else if (k === "live") t.flat++;
  }
  return t;
}

/** Course (`against` flag) → LiveTrack, for tables that carry a course instead of a window. */
export const trackOfCourse = (c: { against: boolean } | null | undefined): LiveTrack => (c ? (c.against ? "against" : "with") : null);

export function LiveTally({ counts, noun = "live windows", expected = "the pattern's way", testId, className = "", updating = false }: {
  counts: LiveTallyCounts;
  /** What is being counted ("live windows", "current spells", …). */
  noun?: string;
  /** What "the right direction" means for this table. */
  expected?: string;
  testId?: string;
  className?: string;
  /** The table's rows are still (re)building (a new bar / scan setting, pair rows): the count is partial. */
  updating?: boolean;
}) {
  const n = counts.with + counts.against;
  if (!n && !counts.flat && !updating) return null;
  const pw = n ? Math.round((counts.with / n) * 100) : 0;
  const pa = n ? 100 - pw : 0;
  const title = [
    `Of the ${n} ${noun} shown with a move so far:`,
    `  ${counts.with} (${pw}%) going ${expected}`,
    `  ${counts.against} (${pa}%) going against it`,
    counts.flat ? `${counts.flat} more are live with no close after the start yet (not counted).` : "",
    "Counts the rows the table shows now, after its filters. Early in a window this is mostly noise.",
    updating ? "UPDATING: the table's rows are still being rebuilt, so this count is partial until the spinner goes away." : "",
  ].filter(Boolean).join("\n");
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded border border-border bg-card/60 px-1.5 py-0.5 text-[11px] font-mono tabular-nums ${className}`}
      title={title}
      data-testid={testId}
      data-with={counts.with}
      data-against={counts.against}
      data-updating={updating ? "true" : undefined}
    >
      {updating && (
        <span className="inline-flex items-center gap-0.5 text-muted-foreground font-sans" data-testid={testId ? `${testId}-updating` : undefined}>
          <Loader2 className="w-3 h-3 animate-spin" />updating…
        </span>
      )}
      <span className={`inline-flex items-center gap-1.5 ${updating ? "opacity-50" : ""}`}>
      <span className="text-muted-foreground font-sans">{n} live:</span>
      <span className="text-emerald-400" data-testid={testId ? `${testId}-with` : undefined}>{pw}% with</span>
      <span className="text-muted-foreground dark:text-muted-foreground/85">·</span>
      <span className="text-yellow-300" data-testid={testId ? `${testId}-against` : undefined}>{pa}% against</span>
      {n > 0 && (
        <span className="inline-flex h-1.5 w-12 overflow-hidden rounded-full bg-yellow-400/40" aria-hidden>
          <span className="h-full bg-emerald-500/80" style={{ width: `${pw}%` }} />
        </span>
      )}
      </span>
    </span>
  );
}
