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

/** A page joins with one entry, and its Screen entry (researchScreen SCREENS) under the same key. `universe` is
 *  whether the bar's `universe` gives the names once the template's state is applied (mcp.test reads each bar):
 *  every one here runs the names its Screen entry reopens with, and MA Slope's bar keeps names only on its Universe
 *  scope, which a reopened screen (a typed list) isn't. The Valuation Screener's two tabs stay out: their reopen
 *  state can't hold the names (their scope is a class filter), while their bars keep the names the scope gives. */
export const TEMPLATE_PAGES: Record<string, TemplatePage> = {
  // pages/Scanner.tsx: <PagePresets storageKey="reit-viz:scanner:presets" … universe={() => activeTickers} pin={universePin} />
  scanner: { title: "Reversion Scanner", key: "reit-viz:scanner:presets", universe: true },
  // pages/FibScreener.tsx: universe={() => scanPool.map((t) => t.ticker)}
  fib: { title: "Fibonacci Analysis", key: "reit-viz:fib:presets", universe: true },
  // pages/GapFillScreener.tsx: universe={() => scanPool.map((t) => t.ticker)}
  gapfill: { title: "Gap Fill (Open gaps)", key: "reit-viz:gap-fill:presets", universe: true },
  // pages/LevelsAndTrendlines.tsx: the Universe or Basket source's tickerList (a reopened screen is the Universe's)
  levels: { title: "Levels & Trendlines", key: "reit-viz:levels:presets", universe: true },
  // pages/MaSlope.tsx: universe={() => (scanScope === "universe" ? universe : [])}; a reopened screen's scope is "list"
  maslope: { title: "MA Slope Inflections", key: "reit-viz:ma-slope:presets", universe: false },
  // pages/MacroSensitivity.tsx: universe={() => targets}
  macrosens: { title: "Macro Sensitivity", key: "reit-viz:macro-sens:presets", universe: true },
  // pages/PatternScreener.tsx: universe={() => (scope === "universe" ? universeFilteredTickers… : null)}
  pattern: { title: "Pattern Screener", key: "reit-viz:pattern-screener:presets", universe: true },
  // pages/Screener.tsx: universe={screenMode !== "coint" ? () => scopedTickers.map((t) => t.ticker) : undefined}
  stock: { title: "Stock Screener", key: "reit-viz:screener:presets", universe: true },
};

/** Pages whose template is the state their nightly screen reopens with (pageScreens PAGE_SCREENS, its `config`):
 *  their "Alert me" and their Templates bar capture the same state. `keeps` is which names the bar keeps with it;
 *  `format: "disloc"` is Correlation's own preset list (lib/dislocPresets), not a PagePresets bar. */
export interface ScreenTemplatePage {
  title: string;
  key: string;
  /** The page screen whose build gives the state. */
  screen: string;
  /** "names": the names asked for; "universe": only on the page's Universe scope (no names asked), its names. */
  keeps: "names" | "universe";
  format?: "disloc";
}
export const SCREEN_TEMPLATE_PAGES: Record<string, ScreenTemplatePage> = {
  // pages/MTFSetups.tsx: <PagePresets storageKey="reit-viz:mtf-setups:presets" capture={serialize} … universe={() => (scope === "universe" ? universeTickers : null)} />
  mtf: { title: "MTF Setups", key: "reit-viz:mtf-setups:presets", screen: "mtf_setups", keeps: "universe" },
  // components/screener/PairsCointegrationScreener.tsx: capture as its "Alert me"'s getConfig, universe={() => tickerList}
  pairscreener: { title: "Pair Screener", key: "reit-viz:pair-screener:presets", screen: "pair_screener", keeps: "names" },
  // pages/Correlation.tsx savePreset: its "Alert me"'s state, the names the scan ran on
  disloc: { title: "Correlation › Dislocations (scan presets)", key: "reit-viz:disloc-scan-presets", screen: "corr_dislocation", keeps: "names", format: "disloc" },
};
/** Every page whose templates the connector writes, by its key in save_page_template and delete_saved. */
export const ALL_TEMPLATE_PAGES: Record<string, { title: string; key: string }> = { ...TEMPLATE_PAGES, ...SCREEN_TEMPLATE_PAGES };

export const templatePrefPath = (key: string): string => `/api/prefs/${encodeURIComponent(key)}`;

/** A page's templates as its bar loads them: a list, or none saved yet. Anything else is refused, as a write would
 *  replace it. */
export async function storedTemplates(api: Api, need: (a: ApiAnswer, what: string) => any, T: { title: string; key: string }): Promise<PagePreset[]> {
  const v = need(await api.get(templatePrefPath(T.key)), `the ${T.title}'s templates`)?.value;
  if (v == null) return [];
  if (!Array.isArray(v)) throw new Error(`the ${T.title}'s templates aren't a list: left as they are`);
  return v as PagePreset[];
}

/** delete_saved's id for one: the page's key and the template's own id. */
export const templateId = (page: string, id: string): string => `${page}:${id}`;
