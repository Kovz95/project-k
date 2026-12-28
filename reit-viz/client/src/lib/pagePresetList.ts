// What a page's Templates bar (components/PagePresets) keeps: one server pref per page, a list of templates. Moved
// out of the component as it stood, so the connector's save_page_template writes the list the bar writes.
import type { TemplateUniverse } from "@/lib/templateUniverse";

export interface PagePreset {
  id: string;
  name: string;
  config: any;
  /** Data mode it was saved in (absent = before data modes = Bloomberg). */
  dataMode?: string;
  /** Exact tickers the page was running on at save (absent on older saves / pages without a universe). */
  universe?: TemplateUniverse;
}

/** The name a save goes under: the typed one, or the next "Preset N". */
export const presetSaveName = (presets: readonly PagePreset[], typed: string): string => typed.trim() || `Preset ${presets.length + 1}`;

/** The list after saving `config` under `nm`: a template of that name is replaced, and the new one goes last. */
export function presetsWithSaved(presets: readonly PagePreset[], nm: string, captured: any, dataMode: string, snap: TemplateUniverse | undefined, now: number): PagePreset[] {
  let config = captured;
  // The pin is page state, not part of a template's definition.
  if (config && typeof config === "object" && "universePin" in config) { const { universePin: _p, ...rest } = config; config = rest; }
  return [...presets.filter((p) => p.name !== nm), { id: `pp-${now}`, name: nm, config, dataMode, ...(snap ? { universe: snap } : {}) }];
}

/** The list after deleting one template. */
export const presetsWithout = (presets: readonly PagePreset[], id: string): PagePreset[] => presets.filter((p) => p.id !== id);
