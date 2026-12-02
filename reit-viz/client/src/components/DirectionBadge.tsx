// "Chart says" cell (docs/absolute-direction-plan.md §4): ▲▲ Up · ▲ Lean up · – Flat ·
// ▼ Lean down · ▼▼ Down + days held; the hover lists the five checks and the record.
import type { DirCell } from "@/lib/useAbsDirection";
import { VERDICT_LABEL } from "@/lib/absDirection";
import { VERDICT_MARK, directionTitle, directionPairSort } from "@/lib/directionColumns";
export * from "@/lib/directionColumns";

const TONE = {
  up: "text-emerald-700 dark:text-emerald-400",
  leanUp: "text-emerald-700 dark:text-emerald-400",
  flat: "text-muted-foreground",
  leanDown: "text-rose-700 dark:text-rose-400",
  down: "text-rose-700 dark:text-rose-400",
} as const;

export function DirectionBadge({ cell, testId, compact = false, days = true }: { cell: DirCell | null | undefined; testId?: string; compact?: boolean; days?: boolean }) {
  if (!cell) return <span className="text-muted-foreground dark:text-muted-foreground/85" data-testid={testId} data-verdict="">—</span>;
  return (
    <span className={`whitespace-nowrap font-mono tabular-nums ${TONE[cell.v]} ${cell.old ? "italic" : ""}`} title={directionTitle(cell)} data-testid={testId} data-verdict={cell.v} data-score={cell.s} data-old={cell.old ? "1" : undefined}>
      {VERDICT_MARK[cell.v]}{compact ? "" : ` ${VERDICT_LABEL[cell.v]}`}{days ? <span className="ml-1 text-[0.85em] text-muted-foreground">{cell.old ? "old" : `${cell.d}d`}</span> : null}
    </span>
  );
}

/** A pair row: each leg's own reading, long leg first ("A ▲▲ / B ▼"), each with its own hover.
 *  `data-score` = directionPairSort (on the single-name ±5 scale). */
export function DirectionPairBadge({ a, b, ca, cb, testId }: { a: string; b: string; ca: DirCell | null | undefined; cb: DirCell | null | undefined; testId?: string }) {
  const s = directionPairSort(ca, cb);
  return (
    <span className="inline-flex items-center gap-1 whitespace-nowrap" data-testid={testId} data-verdict="pair" data-score={s ?? undefined}>
      <span className="text-muted-foreground">{a}</span><DirectionBadge cell={ca} compact days={false} testId={testId ? `${testId}-a` : undefined} />
      <span className="text-muted-foreground">/</span>
      <span className="text-muted-foreground">{b}</span><DirectionBadge cell={cb} compact days={false} testId={testId ? `${testId}-b` : undefined} />
    </span>
  );
}
