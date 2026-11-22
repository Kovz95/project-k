// Row windowing for an existing <table> or row list: keeps its columns, sticky
// header and expandable rows, which a fixed-height VirtualRows can't. Short lists
// render exactly as they always did. Scroll state lives here, so scrolling
// re-renders the table and not the page.
import { useMemo, useState, type ReactNode } from "react";

export interface RowWindow {
  /** False below the threshold: render every row, no spacers. */
  on: boolean;
  start: number;
  end: number;
  padTop: number;
  padBottom: number;
}

const OVERSCAN = 30;
const STEP = 10;
/** Variable-height mode (`heights`): overscan and scroll step in px. */
const OVERSCAN_PX = 900;
const STEP_PX = 240;

export function TableWindow({
  count,
  rowHeight = 25,
  heights,
  threshold = 200,
  maxHeight,
  className = "",
  testId,
  children,
}: {
  count: number;
  /** Estimate in px. Rows may be a little taller; overscan covers the gap. */
  rowHeight?: number;
  /** Per-item heights in px, for items taller than one row (a group of rows sharing rowSpan
   *  cells, a row with an open detail panel). Overrides `rowHeight`; `count` should equal its
   *  length. Seasonal Patterns uses it (docs/eventlab-path-sparklines-plan.md follow-up). */
  heights?: readonly number[];
  threshold?: number;
  /** Scroller height cap in px (default 70% of the window). */
  maxHeight?: number;
  className?: string;
  testId?: string;
  children: (w: RowWindow) => ReactNode;
}) {
  const [top, setTop] = useState(0);
  const on = count > threshold;
  const height = maxHeight ?? (typeof window === "undefined" ? 640 : Math.round(window.innerHeight * 0.7));
  // Prefix offsets for variable heights: offs[i] = top of item i, offs[n] = total.
  const offs = useMemo(() => {
    if (!heights) return null;
    const o = new Float64Array(heights.length + 1);
    for (let i = 0; i < heights.length; i++) o[i + 1] = o[i] + Math.max(0, heights[i] || 0);
    return o;
  }, [heights]);
  let w: RowWindow = { on: false, start: 0, end: count, padTop: 0, padBottom: 0 };
  if (on && offs) {
    const n = offs.length - 1;
    const lo = Math.max(0, top - OVERSCAN_PX), hi = top + height + OVERSCAN_PX;
    // First item whose bottom is below `lo`; first item whose top is past `hi`.
    let a = 0, b = n;
    while (a < b) { const m = (a + b) >> 1; if (offs[m + 1] > lo) b = m; else a = m + 1; }
    const start = Math.min(a, n);
    a = start; b = n;
    while (a < b) { const m = (a + b) >> 1; if (offs[m] >= hi) b = m; else a = m + 1; }
    const end = Math.max(start, a);
    w = { on, start, end, padTop: offs[start], padBottom: offs[n] - offs[end] };
  } else if (on) {
    const span = Math.ceil(height / rowHeight) + OVERSCAN * 2;
    const start = Math.max(0, Math.min(Math.floor(top / rowHeight) - OVERSCAN, count - span));
    const end = Math.min(count, start + span);
    w = { on, start, end, padTop: start * rowHeight, padBottom: (count - end) * rowHeight };
  }
  const step = offs ? STEP_PX : rowHeight * STEP;
  // Always a capped scroller on both axes, even below the threshold: an unbounded
  // box (or a caller's overflow-x-auto) would become the sticky container and the
  // header would scroll away with the page (docs/sticky-headers-plan.md).
  return (
    <div
      className={className}
      style={{ maxHeight: height, overflow: "auto" }}
      data-scroll-table=""
      // Stepped, so a scroll tick inside the overscan renders nothing.
      onScroll={on ? (e) => setTop(Math.floor(e.currentTarget.scrollTop / step) * step) : undefined}
      data-testid={testId}
    >
      {children(w)}
    </div>
  );
}

/** Spacer row for a windowed <tbody>. */
export function SpacerRow({ height, colSpan }: { height: number; colSpan: number }) {
  if (height <= 0) return null;
  return <tr aria-hidden="true"><td colSpan={colSpan} style={{ height, padding: 0, border: 0 }} /></tr>;
}
