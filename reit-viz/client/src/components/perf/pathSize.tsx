// Path sparkline size for every Event Lab › Performance table (docs/eventlab-path-sparklines-plan.md S2).
// One setting for all seven tables, saved with the page state.
import { createContext, useContext } from "react";

export type PathSizeKey = "s" | "m" | "l";
export interface PathSize { key: PathSizeKey; w: number; h: number }

export const PATH_SIZES: Record<PathSizeKey, PathSize> = {
  s: { key: "s", w: 84, h: 18 },
  m: { key: "m", w: 120, h: 24 },
  l: { key: "l", w: 180, h: 34 },
};
export const DEFAULT_PATH_SIZE: PathSizeKey = "m";
export const parsePathSize = (v: unknown): PathSizeKey => (v === "s" || v === "m" || v === "l" ? v : DEFAULT_PATH_SIZE);

const PathSizeContext = createContext<PathSize>(PATH_SIZES[DEFAULT_PATH_SIZE]);
export const PathSizeProvider = PathSizeContext.Provider;
export const usePathSize = () => useContext(PathSizeContext);

/** S / M / L segmented control (next to the Paths toggle). */
export function PathSizeControl({ value, onChange }: { value: PathSizeKey; onChange: (k: PathSizeKey) => void }) {
  return (
    <span className="inline-flex items-center rounded border border-border overflow-hidden" title="Path chart size in every table" data-testid="perf-path-size">
      {(["s", "m", "l"] as const).map((k) => (
        <button
          key={k}
          type="button"
          onClick={() => onChange(k)}
          aria-pressed={value === k}
          className={`h-6 px-1.5 text-[10px] font-medium uppercase ${value === k ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground hover:bg-accent"}`}
          data-testid={`perf-path-size-${k}`}
        >
          {k}
        </button>
      ))}
    </span>
  );
}
