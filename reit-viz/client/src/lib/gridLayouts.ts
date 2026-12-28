// The grids a page of panes or a wall's window takes, and their shape. Moved as they stood out of
// components/GridLayoutPicker (which re-exports them), so code without React reads a grid too: lib/wallCardEdits and
// the connector's edit_wall.

export type GridLayout = "1x1" | "2x1" | "1x2" | "2x2" | "3x2" | "2x3" | "3x3" | "4x2" | "2x4" | "4x4";

export const GRID_OPTIONS: { layout: GridLayout; cols: number; rows: number; label: string }[] = [
  { layout: "1x1", cols: 1, rows: 1, label: "1×1" },
  { layout: "2x1", cols: 2, rows: 1, label: "2×1" },
  { layout: "1x2", cols: 1, rows: 2, label: "1×2" },
  { layout: "2x2", cols: 2, rows: 2, label: "2×2" },
  { layout: "3x2", cols: 3, rows: 2, label: "3×2" },
  { layout: "2x3", cols: 2, rows: 3, label: "2×3" },
  { layout: "3x3", cols: 3, rows: 3, label: "3×3" },
  // 8-tile layouts for landscape / portrait monitors (chart walls).
  { layout: "4x2", cols: 4, rows: 2, label: "4×2" },
  { layout: "2x4", cols: 2, rows: 4, label: "2×4" },
  { layout: "4x4", cols: 4, rows: 4, label: "4×4" },
];

/** Parse a GridLayout string to cols/rows */
export function parseGrid(layout: GridLayout): { cols: number; rows: number } {
  const opt = GRID_OPTIONS.find(o => o.layout === layout);
  return opt ? { cols: opt.cols, rows: opt.rows } : { cols: 1, rows: 1 };
}
