// An indicator config cloned for another pane, moved out of components/IndicatorsPanel as it stood (2026-12-28) so code
// without React (a wall's edits, lib/wallCardEdits) clones one as the panel does; the panel re-exports it.
import type { ActiveIndicators } from "@/components/ChartPane";

/** Deep-clone an indicator config so panes never end up sharing nested
 *  sub-objects (maLines / instances / registry). JSON round-trip is fine here:
 *  configs are plain data, and undefined-valued keys dropping out is
 *  equivalent to "off". Hosts must use this per pane inside apply-to-all. */
export function cloneIndicators(ind: ActiveIndicators): ActiveIndicators {
  return JSON.parse(JSON.stringify(ind));
}
