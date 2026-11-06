// Fixed-height row windowing, so a list of thousands stays fully scrollable with
// a few dozen rows in the DOM. Used wherever a group run replaces a display cap.
import { useState, type ReactNode } from "react";

export function VirtualRows<T>({
  items,
  rowHeight,
  height,
  renderRow,
  className = "",
  testId,
}: {
  items: T[];
  rowHeight: number;
  /** Viewport height in px. The list shrinks to fit when it's shorter. */
  height: number;
  renderRow: (item: T, index: number) => ReactNode;
  className?: string;
  testId?: string;
}) {
  const [top, setTop] = useState(0);
  const total = items.length * rowHeight;
  const first = Math.max(0, Math.floor(top / rowHeight) - 6);
  const last = Math.min(items.length, Math.ceil((top + height) / rowHeight) + 6);
  const rows: ReactNode[] = [];
  for (let i = first; i < last; i++) {
    rows.push(
      <div key={i} style={{ position: "absolute", top: i * rowHeight, left: 0, right: 0, height: rowHeight }}>
        {renderRow(items[i], i)}
      </div>,
    );
  }
  return (
    <div
      className={`overflow-y-auto ${className}`}
      style={{ maxHeight: height }}
      onScroll={(e) => setTop(e.currentTarget.scrollTop)}
      data-testid={testId}
    >
      <div style={{ position: "relative", height: total }}>{rows}</div>
    </div>
  );
}
