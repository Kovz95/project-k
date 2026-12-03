// Ported from stockalert/apps/ui/web/components/sortable-th.tsx by scripts/stock-alerts-port.mjs.
// Generated: edit the original (or the script), not this copy.
import { ArrowDownIcon, ArrowUpDownIcon, ArrowUpIcon } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * A table header cell that sorts by its column when clicked. `shown` is the
 * sort the table displays; the active column gets an arrow (↑ ascending,
 * ↓ descending) and `aria-sort`, the others a faint ↕.
 */
export function SortableTh<K extends string>({
  label,
  sortKey,
  shown,
  onSort,
  className,
}: {
  label: string;
  sortKey: K;
  shown: { by: string; desc: boolean } | null;
  onSort: (key: K) => void;
  className?: string;
}) {
  const active = shown?.by === sortKey;
  const desc = active && shown.desc;
  const Icon = !active ? ArrowUpDownIcon : desc ? ArrowDownIcon : ArrowUpIcon;
  return (
    <th
      className={cn("p-0 text-left font-medium", className)}
      aria-sort={active ? (desc ? "descending" : "ascending") : undefined}
    >
      <button
        type="button"
        onClick={() => onSort(sortKey)}
        className="flex w-full items-center gap-1 p-3 text-left font-medium hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
      >
        {label}
        <Icon
          className={cn("size-3.5 shrink-0", active ? "text-foreground" : "text-muted-foreground/50")}
          aria-hidden
        />
      </button>
    </th>
  );
}
