// A Research page's Templates bar (components/PagePresets) through the connector: save_page_template saves one
// configuration as a template there, which the page's own bar then lists and applies. The template holds what the
// page's saved screens reopen it with (researchScreen reopenConfig: its Screen entry's state), which the bar applies
// with the same apply, and the list is the one the bar's own Save makes (lib/pagePresetList). A page joins with one
// entry in TEMPLATE_PAGES (pageTemplateKeys.ts).
import { z } from "zod";
import { presetSaveName, presetsWithSaved } from "@/lib/pagePresetList";
import { makeTemplateUniverse } from "@/lib/templateUniverse";
import { ASK_FREQUENCIES, SETTINGS_IN, reopenConfig, screenKit, type ScreenArgs } from "./researchScreen";
import { TEMPLATE_PAGES, storedTemplates, templateId, templatePrefPath } from "./pageTemplateKeys";
import { emptyClassFilters } from "@/lib/classFilterCore";
import { SAVED_SCREENS_KEY, UNIVERSAL_SCOPE_OPENING, savedScreenOf, withSavedScreen } from "@/lib/universalSavedScreens";
import type { SweepSettings } from "@/lib/universalSweepDefaults";
import { storedUniversalScreens, universalScreenShown } from "./universalScreens";
import type { Kit } from "./siteTools";
import type { Ctx } from "./tools";

const PAGES = Object.keys(TEMPLATE_PAGES) as [string, ...string[]];

export function pageTemplateTool(k: Kit): void {
  const { tool, api, need } = k;
  const { readAsk, headOf } = screenKit(k);
  // A template of the same name is written over, as the bar's own Save does: so it takes a yes.
  const DELETES = { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false } as const;

  tool("save_page_template", {
    title: "Save a template on a Research page's Templates bar",
    description: [
      "Save one configuration of a Research page as a template on the page's own Templates bar, as its Save there does: the page lists it, and applying it sets the page to these settings on these names and bars.",
      "It takes what research_screen takes for the page (`page`, `settings`, `tickers` or a saved `list` as its names are today, `frequency`, `period`), and nothing is run. The template holds what the page's saved screens reopen it with; the bar's own Save keeps the whole page, so applying this one leaves the rest of the page (sorts, column filters) as it stands.",
      "The names are kept with it where the bar keeps them, for its \"As defined (live)\" or \"Exact saved list\" choice. It is saved in the site's data source now, where the bar shows it.",
      `A template of this \`name\` is replaced only with \`replace: true\` (the bar's Save replaces it). delete_saved (\`page_template\`) deletes one. Pages: ${Object.entries(TEMPLATE_PAGES).map(([k, T]) => `${T.title} (\`${k}\`)`).join(", ")}.`,
    ].join(" "),
    inputSchema: {
      page: z.enum(PAGES), name: z.string().min(1).max(80),
      tickers: z.array(z.string()).max(3000).optional(), list: z.string().max(120).optional(),
      frequency: z.enum(ASK_FREQUENCIES).optional(), period: z.string().min(2).max(8).optional(),
      settings: SETTINGS_IN, replace: z.boolean().default(false),
    },
    annotations: { ...DELETES, title: "Save a template on a Research page's Templates bar" },
  }, (async (a: ScreenArgs & { name: string; replace: boolean }, ctx: Ctx) => {
    const T = TEMPLATE_PAGES[a.page];
    if (!a.name.trim()) throw new Error("the name is empty");
    const { p, s, c, names, fired } = await readAsk({ page: a.page, tickers: a.tickers, list: a.list, frequency: a.frequency, period: a.period, settings: a.settings }, ctx);
    const config = reopenConfig(p, names, c, s);
    if (!config) throw new Error(`${T.title}'s saved screens carry no state, so there is none to keep as a template`);
    const have = await storedTemplates(api, need, T);
    const nm = presetSaveName(have, a.name);
    const twin = have.find((x) => x.name === nm);
    if (twin && !a.replace) {
      return { saved: false, already_there: { id: templateId(a.page, twin.id), name: twin.name, ...(twin.dataMode && twin.dataMode !== "bloomberg" ? { data_source: twin.dataMode } : {}) }, note: "the bar has a template of this name: give another `name`, or `replace: true` to write over it as the bar's Save would" };
    }
    // The bar saves in the data source the page runs in (BOOT_DATA_MODE): the site's now.
    const mode = String(need(await api.get("/api/data-mode"), "the site's data source")?.active ?? "bloomberg");
    const next = presetsWithSaved(have, nm, config, mode, T.universe ? makeTemplateUniverse(names) : undefined, Date.now());
    need(await api.post(templatePrefPath(T.key), { value: next }), "saving the template");
    const made = next[next.length - 1];
    return {
      saved: true, page: T.title, name: nm, id: templateId(a.page, made.id), ...(twin ? { replaced: templateId(a.page, twin.id) } : {}),
      ...headOf(p, s, c, names, fired), ...(mode !== "bloomberg" ? { data_source: mode } : {}), templates_now: next.length,
      opens: `on ${p.route}, from the Templates bar: these settings on these ${names.length} names and ${c.frequency} bars; the rest of the page as it stands`,
    };
  }), true);
}

/** The Universal Hit-Rate screener's "Save screen": a named snapshot of the page's whole configuration in its
 *  Saved screens list (lib/universalSavedScreens, the page's own), which one click applies. It reads what
 *  research_screen reads for the page and runs nothing. */
export function universalScreenTool(k: Kit): void {
  const { tool, api, need } = k;
  const { readAsk } = screenKit(k);
  // A screen of the same name is written over, as the page's Save does: so it takes a yes.
  const DELETES = { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false } as const;

  tool("save_universal_screen", {
    title: "Save a screen on the Universal Hit-Rate screener",
    description: [
      "Save a screen on the Universal Hit-Rate screener, as its \"Save screen\" does: a named snapshot of the page's settings and names, which its Saved screens list applies in one click, then Run.",
      "It takes research_screen's settings for the page (`settings`, `frequency`, and `tickers` or a saved `list`), and runs nothing. The names are kept as the page keeps typed names (its Global scope from blank) and as the exact list, for the page's \"as defined\" or \"exact\" choice.",
      "`signals` isn't taken: the page's signal ids are checked only by a run, so pick them on the page (families are taken). No filters, column filters or geography are kept.",
      "A screen of the same name (exactly, as the page matches) is replaced only with `replace: true`. delete_saved (`universal_screen`) deletes one.",
    ].join(" "),
    inputSchema: {
      name: z.string().min(1).max(80), tickers: z.array(z.string()).max(3000).optional(), list: z.string().max(120).optional(),
      frequency: z.enum(ASK_FREQUENCIES).optional(), settings: SETTINGS_IN, replace: z.boolean().default(false),
    },
    annotations: { ...DELETES, title: "Save a screen on the Universal Hit-Rate screener" },
  }, (async (a: Pick<ScreenArgs, "tickers" | "list" | "frequency" | "settings"> & { name: string; replace: boolean }, ctx: Ctx) => {
    const name = a.name.trim();
    if (!name) throw new Error("the screen needs a name");
    if (a.settings && "signals" in a.settings) throw new Error("signals isn't taken here: the screener's signal ids are checked only by a run (research_screen takes them), so pick them on the page; `families` is taken");
    const { p, s, c, names, metas } = await readAsk({ page: "universal", tickers: a.tickers, list: a.list, frequency: a.frequency, settings: a.settings }, ctx);
    // The settings the page's Run builds from these (its Screen entry's library spec: universalSweepSettings).
    const settings = p.library!.spec(c, s, metas).settings as SweepSettings;
    const have = await storedUniversalScreens(api, need);
    const twin = have.find((x) => x.name === name);
    if (twin && !a.replace) {
      return { saved: false, already_there: universalScreenShown(twin), note: "the page has a screen of this name: give another `name`, or `replace: true` if the person asked to replace it" };
    }
    // The page's id is the time of the press; two of the connector's saves can't share a millisecond's id.
    let now = Date.now();
    while (have.some((x) => x.id === `scr-${now}`)) now++;
    // The page's state with these names typed on its Global scope from blank (its only scope of typed names), as
    // pages/UniversalScreener.tsx saveScreen's own call.
    const snap = savedScreenOf({
      settings, universeMode: "global", classifyDim: UNIVERSAL_SCOPE_OPENING.classifyDim, classifyVal: "", basketId: "",
      globalDim: UNIVERSAL_SCOPE_OPENING.globalDim, globalDimVal: "", globalStart: "blank",
      classFilters: emptyClassFilters(), classSearch: "", manualTickers: names, geoNations: [], geoExchanges: [], colFilters: {}, universeTickers: names,
    }, name, now);
    const next = withSavedScreen(have, snap);
    need(await api.post(templatePrefPath(SAVED_SCREENS_KEY), { value: next }), "saving the screen");
    return {
      saved: true, ...(twin ? { replaced: universalScreenShown(twin) } : {}), screen: universalScreenShown(snap), bars: c.frequency, settings: p.asked(s), screens_now: next.length,
      opens: "on /universal-screener, under Saved screens: one click applies it (as defined, these names on its Global scope; or the exact list), then Run builds its library",
    };
  }), true);
}
