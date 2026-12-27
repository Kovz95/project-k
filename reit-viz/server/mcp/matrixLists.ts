// Correlation's Matrix tab through the connector: save_matrix_list saves a named list of series under the matrix's
// Saved lists, as the tab's Save does (lib/matrixLists, the page's own rule), so that one click there loads it.
// delete_saved's matrix_list deletes one.
import { z } from "zod";
import { MATRIX_DEFAULTS } from "@/lib/correlationRuns";
import { MATRIX_LISTS_KEY, matrixListNamed, matrixListsWithSaved, sanitizeMatrixLists, type MatrixList } from "@/lib/matrixLists";
import { templatePrefPath } from "./pageTemplateKeys";
import type { Kit } from "./siteTools";
import type { Api, ApiAnswer } from "./tools";

/** The page's series picker writes a basket leg as this and the basket's id (lib/driverScanRun BASKET_SPEC_PREFIX;
 *  mcp.test holds the two). */
const BASKET_PREFIX = "BASKET:";

/** The tab's saved lists as it loads them (sanitizeMatrixLists): none saved yet is none. Anything but a list is
 *  refused, as a write would replace it. */
export async function storedMatrixLists(api: Api, need: (a: ApiAnswer, what: string) => any): Promise<MatrixList[]> {
  const v = need(await api.get(templatePrefPath(MATRIX_LISTS_KEY)), "Correlation's matrix lists")?.value;
  if (v == null) return [];
  if (!Array.isArray(v)) throw new Error("Correlation's matrix lists aren't a list: left as they are");
  return sanitizeMatrixLists(v);
}

export function matrixListTool(k: Kit): void {
  const { tool, api, need } = k;
  // A list of the same name is written over, as the tab's Save does: so it takes a yes.
  const DELETES = { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false } as const;

  tool("save_matrix_list", {
    title: "Save a list of series on Correlation's Matrix tab",
    description: [
      "Save a named list of series under Correlation › Matrix's Saved lists, as the tab's Save does: one click there loads them as the matrix's series (and its Custom scope).",
      "Give `series` as run_page's correlation_matrix takes them (TICKER, TICKER:metric, MACRO:id, or BASKET:<a saved basket's id or name>), or a saved `list` with a `metric`, each member as TICKER:metric. They are kept in the page's own spelling (TICKER:close for a bare ticker, a basket by its id), in order, each once.",
      "A macro series must be in the site's macro catalog and a basket must be saved. Saving under a name the tab already has (in any case) replaces that list's series only with `replace: true`, keeping its name, as the tab's Save and its ↻ do. delete_saved (`matrix_list`) deletes one. One list for both data sources.",
    ].join(" "),
    inputSchema: {
      name: z.string().min(1).max(80),
      series: z.array(z.string().min(1).max(120)).max(300).optional(), list: z.string().max(120).optional(), metric: z.string().min(1).max(60).optional(),
      replace: z.boolean().default(false),
    },
    annotations: { ...DELETES, title: "Save a list of series on Correlation's Matrix tab" },
  }, (async (a: { name: string; series?: string[]; list?: string; metric?: string; replace: boolean }) => {
    if (!a.name.trim()) throw new Error("the name is empty");
    if (!!a.list === !!a.series?.length) throw new Error("give series or a saved list, one of the two");
    if (a.metric && !a.list) throw new Error("metric goes with a list: write a series as TICKER:metric");
    const asked = a.list ? (await k.basket(api, a.list)).tickers.map((t) => `${t}:${a.metric ?? MATRIX_DEFAULTS.metric}`) : a.series!;
    const specs = await pickerSpecs(k, asked.map((x) => x.trim()).filter(Boolean));
    if (!specs.length) throw new Error("no series to save");
    const have = await storedMatrixLists(api, need);
    const twin = matrixListNamed(have, a.name.trim());
    if (twin && !a.replace) {
      return { saved: false, already_there: { id: twin.id, name: twin.name, series: twin.specs.length }, note: "the tab has a list of this name: give another `name`, or `replace: true` to give it these series" };
    }
    const next = matrixListsWithSaved(have, a.name, specs, Date.now());
    need(await api.post(templatePrefPath(MATRIX_LISTS_KEY), { value: next }), "saving the matrix list");
    const made = twin ? next.find((l) => l.id === twin.id)! : next[next.length - 1];
    return {
      saved: true, name: made.name, id: made.id, ...(twin ? { replaced: true, had: twin.specs.length } : {}), series: made.specs, lists_now: next.length,
      opens: "on /correlation, Matrix tab: under Saved lists, one click loads these as the matrix's series; run_page correlation_matrix reads them as they are",
    };
  }), true);
}

/** Each asked series in Correlation's picker's own spelling, the first of each kept: the page adds a series only once.
 *  A macro series must be in the site's catalog and a basket must be saved. */
export async function pickerSpecs(k: Pick<Kit, "api" | "need" | "upper" | "okTicker">, xs: string[]): Promise<string[]> {
  const { api, need, upper, okTicker } = k;
  let macros: Set<string> | null = null, baskets: { id: string; name: string }[] | null = null;
  const out: string[] = [];
  for (const x of xs) {
    let spec: string;
    if (/^MACRO:/i.test(x)) {
      const id = x.slice("MACRO:".length).trim();
      macros ??= new Set((need(await api.get("/api/macro/catalog"), "the macro catalog") as { id: string }[]).map((s) => s.id));
      if (!macros.has(id)) throw new Error(`no macro series "${id}" in the site's catalog (macro_series lists it)`);
      spec = `MACRO:${id}`;
    } else if (x.toUpperCase().startsWith(BASKET_PREFIX)) {
      const want = x.slice(BASKET_PREFIX.length).trim();
      baskets ??= (need(await api.get("/api/baskets"), "the baskets")?.baskets ?? []) as { id: string; name: string }[];
      const b = baskets.find((y) => y.id === want) ?? baskets.find((y) => y.name.trim().toLowerCase() === want.toLowerCase());
      if (!b) throw new Error(`no saved basket "${want}"`);
      spec = `${BASKET_PREFIX}${b.id}`;
    } else {
      const [t, ...rest] = x.split(":");
      const ticker = upper(t.trim());
      if (!okTicker(ticker)) throw new Error(`not a series: ${x}`);
      spec = `${ticker}:${rest.join(":").trim() || "close"}`;
    }
    if (!out.includes(spec)) out.push(spec);
  }
  return out;
}
