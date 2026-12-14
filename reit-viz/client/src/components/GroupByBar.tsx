// The "Group by" row above Universe › Workbook, Global and Baskets
// (docs/universe-group-by-plan.md §3). Test ids: <prefix>-group-bar, -group-by,
// -group-nested, -collapse-all, -group-summary.
import { Hinted } from "@/components/Hinted";
import type { Hint } from "@/lib/hints/types";

export interface GroupByBarProps {
  prefix: string;
  /** Visible levels, broad → narrow, with the labels the table's headers use. */
  levels: Array<{ key: string; label: string }>;
  groupBy: string;
  onGroupBy: (level: string) => void;
  nested: boolean;
  onNested: (nested: boolean) => void;
  /** The picked level is the top one (Nested changes nothing there). */
  atTopLevel: boolean;
  /** Header rows in the tree; null while not grouped. */
  groupCount: number | null;
  nameCount: number;
  /** Replaces the "N groups · M names" text (null = none). */
  summary?: string | null;
  allCollapsed: boolean;
  onToggleAll: () => void;
  hint: Hint;
  className?: string;
}

export function GroupByBar({ prefix, levels, groupBy, onGroupBy, nested, onNested, atTopLevel, groupCount, nameCount, summary, allCollapsed, onToggleAll, hint, className = "" }: GroupByBarProps) {
  const text =
    summary !== undefined
      ? summary
      : groupCount != null
        ? `${groupCount.toLocaleString()} group${groupCount === 1 ? "" : "s"} · ${nameCount.toLocaleString()} name${nameCount === 1 ? "" : "s"}`
        : null;
  return (
    <div className={`flex-shrink-0 flex flex-wrap items-center gap-3 px-3 py-1 border-b border-border bg-card/60 text-[11px] ${className}`} data-testid={`${prefix}-group-bar`}>
      <Hinted id={`${prefix}-group-by`} hint={hint} span>
        <label className="inline-flex items-center gap-1.5">
          <span className="text-muted-foreground">Group by</span>
          <select
            value={groupBy}
            onChange={(e) => onGroupBy(e.target.value)}
            className="h-6 px-1.5 rounded border border-border bg-background text-[11px] focus:outline-none focus:ring-1 focus:ring-primary"
            data-testid={`${prefix}-group-by`}
          >
            <option value="none">None</option>
            {levels.map((l) => (
              <option key={l.key} value={l.key}>{l.label}</option>
            ))}
          </select>
        </label>
      </Hinted>
      {groupBy !== "none" && (
        <label className="inline-flex items-center gap-1 cursor-pointer" title="On: every level from the top down to the one picked. Off: that level only.">
          <input
            type="checkbox"
            checked={nested}
            onChange={(e) => onNested(e.target.checked)}
            disabled={atTopLevel}
            className="h-3 w-3"
            data-testid={`${prefix}-group-nested`}
          />
          <span>Nested</span>
        </label>
      )}
      {groupCount != null && groupCount > 0 && (
        <button
          type="button"
          onClick={onToggleAll}
          className="h-6 px-2 rounded text-[10px] border border-border text-muted-foreground hover:text-foreground hover:bg-card/80"
          data-testid={`${prefix}-collapse-all`}
        >
          {allCollapsed ? "Expand all" : "Collapse all"}
        </button>
      )}
      {text && (
        <span className="text-[10px] text-muted-foreground" data-testid={`${prefix}-group-summary`}>
          {text}
        </span>
      )}
    </div>
  );
}
