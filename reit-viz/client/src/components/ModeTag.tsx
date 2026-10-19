/**
 * Saved items (Charts views, My Charts, page presets …) remember the data mode
 * they were saved in (docs/data-source-modes-plan.md). Lists show the other
 * mode's items with a chip, and one app-wide toggle hides them.
 *   <ModeChip mode={item.dataMode} />  — renders only for the other mode
 *   const f = useModeItemFilter();  list.filter((x) => f.keep(x.dataMode))
 *   <OtherModeToggle />  — "Show Bloomberg items" checkbox (only when some exist)
 */
import { useEffect, useState } from "react";
import { DATA_MODE_LABEL, foreignModeLabel, type DataMode } from "@/lib/dataMode";
import { BOOT_DATA_MODE } from "@/lib/dataModeBoot";

const SHOW_KEY = "reit-viz:saved-items-show-other-mode";
const CHANGED = "reit-viz:saved-items-show-other-mode-changed";

function readShow(): boolean {
  try { return localStorage.getItem(SHOW_KEY) !== "0"; } catch { return true; }
}

export function useModeItemFilter() {
  const [showOther, setShowOtherState] = useState(readShow);
  useEffect(() => {
    const on = () => setShowOtherState(readShow());
    window.addEventListener(CHANGED, on);
    return () => window.removeEventListener(CHANGED, on);
  }, []);
  const setShowOther = (v: boolean) => {
    try { localStorage.setItem(SHOW_KEY, v ? "1" : "0"); } catch { /* private window */ }
    window.dispatchEvent(new Event(CHANGED));
  };
  /** Untagged items count as Bloomberg (saved before data modes). */
  const keep = (mode: unknown) => showOther || !foreignModeLabel(mode);
  return { showOther, setShowOther, keep };
}

export function ModeChip({ mode, testId }: { mode: unknown; testId?: string }) {
  const label = foreignModeLabel(mode);
  if (!label) return null;
  return (
    <span
      className="flex-shrink-0 px-1 rounded border border-amber-500/40 text-amber-300 text-[9px] font-normal leading-tight"
      title={`Saved in ${label} mode — tickers or metrics may be missing in ${DATA_MODE_LABEL[BOOT_DATA_MODE as DataMode]} mode`}
      data-testid={testId}
    >
      {label}
    </span>
  );
}

/** Checkbox to show/hide the other mode's saved items; hidden when `count` is 0. */
export function OtherModeToggle({ count, className = "" }: { count: number; className?: string }) {
  const { showOther, setShowOther } = useModeItemFilter();
  if (!count) return null;
  const other = DATA_MODE_LABEL[(BOOT_DATA_MODE === "bloomberg" ? "factset" : "bloomberg") as DataMode];
  return (
    <label className={`flex items-center gap-1 text-[10px] text-muted-foreground cursor-pointer select-none ${className}`} data-testid="other-mode-toggle">
      <input type="checkbox" className="h-3 w-3" checked={showOther} onChange={(e) => setShowOther(e.target.checked)} />
      Show {other} items ({count})
    </label>
  );
}
