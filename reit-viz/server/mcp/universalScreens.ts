// The Universal Hit-Rate screener's saved screens (its "Save screen" and Saved screens list), as the page keeps
// them (lib/universalSavedScreens): read, shown, and deleted through delete_saved's universal_screen.
// save_universal_screen (pageTemplates.ts) saves one. Kept apart so siteTools can read it without loading
// researchScreen, which loads siteTools.
import { SAVED_SCREENS_KEY, savedScreensWithout, type SavedScreen } from "@/lib/universalSavedScreens";
import { templatePrefPath } from "./pageTemplateKeys";
import type { Api, ApiAnswer } from "./tools";

/** The page's saved screens as it loads them: none saved yet is none. Anything but a list is refused, as a write
 *  would replace it. */
export async function storedUniversalScreens(api: Api, need: (a: ApiAnswer, what: string) => any): Promise<SavedScreen[]> {
  const v = need(await api.get(templatePrefPath(SAVED_SCREENS_KEY)), "the Universal Hit-Rate screener's saved screens")?.value;
  if (v == null) return [];
  if (!Array.isArray(v)) throw new Error("the Universal Hit-Rate screener's saved screens aren't a list: left as they are");
  return v as SavedScreen[];
}

export const universalScreenShown = (x: SavedScreen) => ({
  id: x.id, name: x.name, scope: x.universeMode,
  names: Array.isArray(x.universe?.tickers) ? x.universe!.tickers.length : Array.isArray(x.manualTickers) ? x.manualTickers.length : null,
  bars: x.settings?.barMode ?? "daily", horizon: x.settings?.horizon ?? null,
});

export const universalScreenKind = (api: Api, need: (a: ApiAnswer, what: string) => any) => ({
  what: "a screen saved on the Universal Hit-Rate screener (its Saved screens)",
  list: async () => (await storedUniversalScreens(api, need)).map((x) => ({ ...x, label: x.name } as unknown as { id: string; label: string; [k: string]: unknown })),
  // The page's × (pages/UniversalScreener.tsx deleteScreen → savedScreensWithout).
  del: async (id: number | string) =>
    need(await api.post(templatePrefPath(SAVED_SCREENS_KEY), { value: savedScreensWithout(await storedUniversalScreens(api, need), String(id)) }), "deleting the saved screen"),
  shown: (x: Record<string, unknown>) => universalScreenShown(x as unknown as SavedScreen),
});
