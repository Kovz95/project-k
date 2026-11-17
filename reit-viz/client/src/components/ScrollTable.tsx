// The scroll box for a long table, so its column names stay frozen while you
// scroll (docs/sticky-headers-plan.md). The box scrolls on BOTH axes: a separate
// `overflow-x-auto` wrapper anywhere between the <thead> and the scroller would
// become the sticky container and the header would scroll away with the page.
//
// Rules for the table inside:
//   - <thead className={STICKY_HEAD}>   (sticky on the thead, never on each <th>)
//   - each header cell gets HEAD_CELL   (opaque: a <tr> background doesn't paint
//                                        behind sticky cells under border-collapse)
//   - a frozen first column: body cells STICKY_COL, its header cell STICKY_CORNER
//   - rounded/clipped parents use `overflow-clip`, not `overflow-hidden`
import type { CSSProperties, ReactNode } from "react";

/** Sticky header group. z-20 sits above a frozen body column (z-10). */
export const STICKY_HEAD = "sticky top-0 z-20";
/** Opaque header cell background. */
export const HEAD_CELL = "bg-card";
/** Frozen first-column body cell. */
export const STICKY_COL = "sticky left-0 z-10 bg-card";
/** Header cell of a frozen first column: above both the header row and the column. */
export const STICKY_CORNER = "sticky left-0 z-30 bg-card";

export function ScrollTable({
  maxHeight = "70vh",
  fill = false,
  className = "",
  style,
  testId,
  children,
}: {
  /** Height cap for the box. Ignored with `fill`. */
  maxHeight?: string;
  /** Fill the parent instead of capping. Needs an h-full / flex-col / min-h-0 chain down from the page root. */
  fill?: boolean;
  className?: string;
  style?: CSSProperties;
  testId?: string;
  children: ReactNode;
}) {
  return (
    <div
      className={`${fill ? "flex-1 min-h-0" : ""} overflow-auto ${className}`.trim()}
      style={fill ? style : { maxHeight, ...style }}
      data-testid={testId}
      data-scroll-table=""
    >
      {children}
    </div>
  );
}
