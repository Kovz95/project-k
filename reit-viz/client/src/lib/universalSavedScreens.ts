// The Universal Hit-Rate screener's saved screens (pages/UniversalScreener.tsx): what a saved screen keeps, the one
// its "Save screen" makes of the page's state, and the list a save or a delete leaves. Moved out of the page as they
// stood, so that the connector's save_universal_screen makes the page's own screen. No React and no fetches.
import { serializeClassFilters, type ClassFilters } from "@/lib/classFilterCore";
import { makeTemplateUniverse, type TemplateUniverse } from "@/lib/templateUniverse";
import type { ColumnFilterState } from "@/lib/columnFilters";
import type { ScopeStart } from "@/lib/groupScope";
import type { SweepSettings } from "@/lib/universalSweepDefaults";

export type UniverseMode = "all" | "classification" | "basket" | "global";

export const SAVED_SCREENS_KEY = "reit-viz:universal-screener:saved-screens";

/** The level the page's Classification and Global scopes open on. */
export const UNIVERSAL_SCOPE_OPENING = { classifyDim: "sector", globalDim: "sector" };

// A named snapshot of the WHOLE screen configuration: universe scope, every
// filter, and all sweep settings — apply restores everything in one click.
export interface SavedScreen {
  id: string;
  name: string;
  settings: SweepSettings;
  universeMode: UniverseMode;
  classifyDim: string;
  classifyVal: string;
  basketId: string;
  globalDim: string;
  globalDimVal: string;
  /** Absent on screens saved before blank starts → "all" (plan D3). */
  globalStart?: ScopeStart;
  classFilters: Record<string, string[]>;
  classSearch: string;
  manualTickers: string[];
  geoNations: string[];
  geoExchanges: string[];
  /** Results-table column filters (lib/columnFilters); absent on older saves. */
  colFilters?: ColumnFilterState;
  /** Exact tickers the screen ran on when saved (lib/universePin); absent on older saves. */
  universe?: TemplateUniverse;
}

/** The page's state a saved screen is made from. */
export interface SavedScreenState {
  settings: SweepSettings;
  universeMode: UniverseMode; classifyDim: string; classifyVal: string; basketId: string; globalDim: string; globalDimVal: string; globalStart: ScopeStart;
  classFilters: ClassFilters; classSearch: string; manualTickers: Iterable<string>;
  geoNations: Iterable<string>; geoExchanges: Iterable<string>;
  colFilters: ColumnFilterState;
  /** The names the page's scope gives now. */
  universeTickers: readonly string[];
}

/** The screen the page's "Save screen" makes of its state, under `name`, at `now`. */
export function savedScreenOf(st: SavedScreenState, name: string, now: number): SavedScreen {
  const { settings, universeMode, classifyDim, classifyVal, basketId, globalDim, globalDimVal, globalStart, classSearch } = st;
  return {
    id: `scr-${now}`,
    name,
    settings,
    universeMode, classifyDim, classifyVal, basketId, globalDim, globalDimVal, globalStart,
    classFilters: serializeClassFilters(st.classFilters),
    classSearch,
    manualTickers: Array.from(st.manualTickers),
    geoNations: Array.from(st.geoNations),
    geoExchanges: Array.from(st.geoExchanges),
    colFilters: st.colFilters,
    universe: makeTemplateUniverse(st.universeTickers),
  };
}

/** The list a save leaves: a screen of the same name gives way, and the new one goes last. */
export const withSavedScreen = (list: SavedScreen[], snap: SavedScreen): SavedScreen[] => [...list.filter((s) => s.name !== snap.name), snap];

/** The list a delete leaves. */
export const savedScreensWithout = (list: SavedScreen[], id: string): SavedScreen[] => list.filter((s) => s.id !== id);
