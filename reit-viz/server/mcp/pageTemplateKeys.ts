// The Research pages whose Templates bar (components/PagePresets) the connector writes: save_page_template
// (pageTemplates.ts) saves one, delete_saved's page_template deletes one. Kept apart from pageTemplates.ts so that
// siteTools can read it without loading researchScreen, which loads siteTools.
import type { PagePreset } from "@/lib/pagePresetList";
import type { Api, ApiAnswer } from "./tools";

export interface TemplatePage {
  /** The page's own name. */
  title: string;
  /** Its Templates bar's server pref (the bar's storageKey; its Screen entry's presetKey, mcp.test holds the two). */
  key: string;
  /** Does its bar keep the names the page ran on (PagePresets' `universe`)? */
  universe: boolean;
}

/** A page joins with one entry, and its Screen entry (researchScreen SCREENS) under the same key. */
export const TEMPLATE_PAGES: Record<string, TemplatePage> = {
  // pages/Scanner.tsx: <PagePresets storageKey="reit-viz:scanner:presets" … universe={() => activeTickers} pin={universePin} />
  scanner: { title: "Reversion Scanner", key: "reit-viz:scanner:presets", universe: true },
};

export const templatePrefPath = (key: string): string => `/api/prefs/${encodeURIComponent(key)}`;

/** A page's templates as its bar loads them: a list, or none saved yet. Anything else is refused, as a write would
 *  replace it. */
export async function storedTemplates(api: Api, need: (a: ApiAnswer, what: string) => any, T: TemplatePage): Promise<PagePreset[]> {
  const v = need(await api.get(templatePrefPath(T.key)), `the ${T.title}'s templates`)?.value;
  if (v == null) return [];
  if (!Array.isArray(v)) throw new Error(`the ${T.title}'s templates aren't a list: left as they are`);
  return v as PagePreset[];
}

/** delete_saved's id for one: the page's key and the template's own id. */
export const templateId = (page: string, id: string): string => `${page}:${id}`;
