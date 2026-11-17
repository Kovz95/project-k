// Row windowing for an existing <table> or row list: keeps its columns, sticky
// header and expandable rows, which a fixed-height VirtualRows can't. Short lists
// render exactly as they always did. Scroll state lives here, so scrolling
// re-renders the table and not the page.
import { useState, type ReactNode } from "react";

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

export function TableWindow({
  count,
  rowHeight = 25,
  threshold = 200,
  className = "",
  testId,
  children,
}: {
  count: number;
  /** Estimate in px. Rows may be a little taller; overscan covers the gap. */
  rowHeight?: number;
  threshold?: number;
  className?: string;
  testId?: string;
  children: (w: RowWindow) => ReactNode;
}) {
  const [top, setTop] = useState(0);
  const on = count > threshold;
  const height = typeof window === "undefined" ? 640 : Math.round(window.innerHeight * 0.7);
  let w: RowWindow = { on: false, start: 0, end: count, padTop: 0, padBottom: 0 };
  if (on) {
    const span = Math.ceil(height / rowHeight) + OVERSCAN * 2;
    const start = Math.max(0, Math.min(Math.floor(top / rowHeight) - OVERSCAN, count - span));
    const end = Math.min(count, start + span);
    w = { on, start, end, padTop: start * rowHeight, padBottom: (count - end) * rowHeight };
  }
  // Always a capped scroller on both axes, even below the threshold: an unbounded
  // box (or a caller's overflow-x-auto) would become the sticky container and the
  // header would scroll away with the page (docs/sticky-headers-plan.md).
  return (
    <div
      className={className}
      style={{ maxHeight: height, overflow: "auto" }}
      data-scroll-table=""
      // Stepped, so a scroll tick inside the overscan renders nothing.
      onScroll={on ? (e) => setTop(Math.floor(e.currentTarget.scrollTop / (rowHeight * STEP)) * rowHeight * STEP) : undefined}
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
