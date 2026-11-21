// One Path cell (docs/eventlab-path-sparklines-plan.md S1): loading shimmer → the sparkline, a
// "—" that says why, or a retry button. Registers itself with the table's queue so on-screen
// cells load first.
import { useCallback, useSyncExternalStore, type ReactNode } from "react";
import { RotateCw } from "lucide-react";
import { isSparkFailure } from "@/lib/sparkQueue";
import type { SparkLookup } from "@/lib/perfPathsData";
import { usePathSize } from "@/components/perf/pathSize";

export function SparkCell<T>({ id, q, render, none = "No path for this row", testId }: {
  /** The row's id in the queue (ticker / window key). */
  id: string;
  q: SparkLookup<T>;
  render: (v: T) => ReactNode;
  /** Tooltip on the "—" (no data for this row). */
  none?: string;
  /** Base testid; the states get `-loading` / `-none` / `-retry`. */
  testId?: string;
}) {
  const size = usePathSize();
  // Subscribes to this row only: a landed result re-renders this cell, not the whole table.
  const subscribe = useCallback((cb: () => void) => q.subscribe(id, cb), [q, id]);
  const v = useSyncExternalStore(subscribe, () => q.get(id));
  const ref = useCallback((el: HTMLSpanElement | null) => q.watch(id, el), [q, id]);
  const state = v === undefined ? "loading" : v === null ? "none" : isSparkFailure(v) ? "failed" : "ready";
  return (
    <span ref={ref} className="inline-flex items-center align-middle" style={{ minWidth: size.w, minHeight: size.h }} data-spark-cell={state}>
      {v === undefined ? (
        <span className="inline-block rounded bg-muted/30 animate-pulse" style={{ width: size.w, height: size.h }} data-testid={testId ? `${testId}-loading` : undefined} />
      ) : v === null ? (
        <span className="inline-block text-[9px] text-muted-foreground" style={{ width: size.w }} title={none} data-testid={testId ? `${testId}-none` : undefined}>—</span>
      ) : isSparkFailure(v) ? (
        <button
          type="button"
          className="inline-flex items-center gap-1 text-[10px] text-amber-700 dark:text-amber-400 hover:underline"
          style={{ width: size.w }}
          onClick={(e) => { e.stopPropagation(); q.retry(id); }}
          title={`Couldn't load this path (${v.reason}). Click to try again.`}
          data-testid={testId ? `${testId}-retry` : undefined}
        >
          <RotateCw className="w-3 h-3" /> retry
        </button>
      ) : (
        render(v as T)
      )}
    </span>
  );
}
