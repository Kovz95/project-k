// A name's custom tag values as small pills (docs/custom-tags-plan.md §2.4), for
// ticker-picker rows. Renders nothing for an untagged name or with no tag columns.
import { tagValuesOf, useTagVersion } from "@/lib/tickerTags";

export function TagPills({ row, max = 2, className = "" }: { row: { ticker?: unknown; fdsTicker?: unknown } | string; max?: number; className?: string }) {
  useTagVersion(); // re-render when a value changes
  const tags = tagValuesOf(row);
  if (!tags.length) return null;
  const shown = tags.slice(0, max);
  const title = tags.map((t) => `${t.column.name}: ${t.value}`).join("\n");
  return (
    <span className={`inline-flex items-center gap-0.5 flex-shrink-0 ${className}`} title={title} data-testid="tag-pills">
      {shown.map((t) => (
        <span key={t.column.id} className="text-[9px] font-mono px-1 rounded bg-violet-500/15 text-violet-800 dark:text-violet-300 whitespace-nowrap max-w-[90px] truncate">
          {t.value}
        </span>
      ))}
      {tags.length > max && <span className="text-[9px] text-muted-foreground">+{tags.length - max}</span>}
    </span>
  );
}
