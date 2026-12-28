// Correlation › Dislocations' named scan presets (pages/Correlation.tsx savePreset / deletePreset), moved out of the
// page as they stood, so the connector's save_page_template writes the list the page writes. Pure.
import type { TemplateUniverse } from "@/lib/templateUniverse";

/** The page's presets pref (also read by the command palette). */
export const DISLOC_PRESETS_KEY = "reit-viz:disloc-scan-presets";

/** The name a save goes under: the typed one, or the next "Preset N". */
export const dislocPresetName = (typed: string, count: number): string => typed.trim() || `Preset ${count + 1}`;

/** A preset: its id (the time of the save), its name, the scanner's state (the page's live config with its table
 *  filters), and the names the scan ran on. */
export const dislocPresetOf = <C extends object>(name: string, state: C, universe: TemplateUniverse | undefined, now: number) =>
  ({ id: `dp-${now}`, name, ...state, universe });

/** The list after saving one: a preset of that name is replaced, and the new one goes last. */
export const dislocPresetsWithSaved = <P extends { name: string }>(presets: readonly P[], p: P): P[] => [...presets.filter((x) => x.name !== p.name), p];
