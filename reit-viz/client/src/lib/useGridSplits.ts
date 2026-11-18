// Drag-resizable chart-grid splits (Charts pane grid, Correlation pairwise grid) that ride the
// workspace (entry `<key>` = { cols, rows }).
//
// The grids reset their splits to equal whenever the grid's dimensions change (layout or pane
// count), and panes arrive asynchronously, so a plain "restore on mount" would be wiped. Instead:
// whenever the dimensions change (or a workspace loads) the SAVED splits are used if their
// lengths fit the new dimensions, else equal splits. Saves happen only on an explicit change
// (drag end / auto-size), never from the automatic reset.
import { useCallback, useEffect, useRef, useState } from "react";
import { useWorkspaceContext } from "./workspaceContext";
import { isFracArray } from "./useResizableWidth";

const equal = (n: number) => Array(Math.max(0, n)).fill(1) as number[];

export function useGridSplits(key: string, dims: { cols: number; rows: number }) {
  const ws = useWorkspaceContext();
  const readSaved = (): { cols?: unknown; rows?: unknown } | null => {
    const c = ws.getCachedState(key);
    return c && typeof c === "object" ? c : null;
  };
  const pick = (n: number, saved: unknown) => (isFracArray(saved) && saved.length === n ? saved : equal(n));

  const [colFracs, setColFracs] = useState<number[]>(() => pick(dims.cols, readSaved()?.cols));
  const [rowFracs, setRowFracs] = useState<number[]>(() => pick(dims.rows, readSaved()?.rows));

  useEffect(() => {
    const s = readSaved();
    setColFracs(pick(dims.cols, s?.cols));
    setRowFracs(pick(dims.rows, s?.rows));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dims.cols, dims.rows, ws.restoreGen, key]);

  const latest = useRef({ colFracs, rowFracs });
  latest.current = { colFracs, rowFracs };

  /** Save the current splits (call after a drag ends; waits a tick for the last move to render). */
  const save = useCallback(() => {
    setTimeout(() => ws.pushState(key, { cols: latest.current.colFracs, rows: latest.current.rowFracs }), 50);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  /** Back to equal splits, and save that. */
  const reset = useCallback(() => {
    const c = equal(dims.cols), r = equal(dims.rows);
    setColFracs(c); setRowFracs(r);
    ws.pushState(key, { cols: c, rows: r });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, dims.cols, dims.rows]);

  return { colFracs, setColFracs, rowFracs, setRowFracs, save, reset };
}
