// Plain-English column header (docs/plain-english-headers-plan.md P0.3): a wrapping
// label with an instant hover definition (Hinted), optional sort button and
// optional filter control. Drop inside an existing <th>.
//   <th><ColHead label="Hit target 3M %" hint={{ does: "…" }} col="hit" sort={sort} /></th>
import * as React from "react";
import { Hinted } from "@/components/Hinted";
import { SortIndicator, type TableSort } from "@/lib/useTableSort";
import type { Hint } from "@/lib/hints/types";
import { cn } from "@/lib/utils";

export interface ColHeadProps {
  label: React.ReactNode;
  /** Hover definition. */
  hint?: Hint | string;
  /** Column key: used for data-col, the hint id and the sort key. */
  col: string;
  /** Hint id override (defaults to `col-<col>`). */
  hintId?: string;
  align?: "left" | "right" | "center";
  /** Either a useTableSort handle, or explicit active/dir/onSort for hand-rolled sorts. */
  sort?: TableSort<any>;
  active?: boolean;
  dir?: "asc" | "desc";
  onSort?: () => void;
  filter?: React.ReactNode;
  /** Allow wrapping to 2 lines (default true). */
  wrap?: boolean;
  className?: string;
}

export function ColHead({ label, hint, col, hintId, align = "left", sort, active, dir, onSort, filter, wrap = true, className }: ColHeadProps) {
  const isActive = sort ? sort.sortKey === col : !!active;
  const sortDir = sort ? sort.sortDir : dir ?? "desc";
  const click = sort ? () => sort.onSort(col) : onSort;
  const text = <span className={cn("inline-block", wrap ? "whitespace-normal min-w-[3.5rem] max-w-[8rem]" : "whitespace-nowrap")}>{label}</span>;
  const labelled = hint ? <Hinted id={hintId ?? `col-${col}`} hint={hint} span>{text}</Hinted> : text;
  const body = click ? (
    <button type="button" onClick={click}
      className={cn("inline-flex items-end gap-0.5 select-none hover:text-foreground transition-colors", isActive && "text-foreground",
        align === "right" ? "justify-end flex-row-reverse text-right" : align === "center" ? "justify-center text-center" : "text-left")}>
      {labelled}
      <SortIndicator active={isActive} dir={sortDir} />
    </button>
  ) : labelled;
  return (
    <span data-col={col} className={cn("inline-flex items-end gap-0.5 leading-tight", align === "right" && "flex-row-reverse", className)}>
      {body}
      {filter}
    </span>
  );
}
