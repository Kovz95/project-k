// Auto baskets as lists for the alert app (docs/valuation-alerts-and-lists-plan.md, "Auto baskets and tag values").
// The browser builds its auto baskets (classification values, countries, exchanges, a subindustry's splits, tag values)
// from what it loaded; the alert app's copy of the lists (./copy.ts) needs them on the server, so they are built here by
// the same rule (`buildAutoBasketDefs`, client/src/lib/autoBasketsCore.ts) from the server's own files: the workbook's
// names without the hidden ones, the reclassifications (one store for every browser), the Global Universe joined with
// the alert app's listings, and the tag columns. They go there as kind "auto", Discord off unless switched on from the
// Lists page (the pref AUTO_SWITCH_KEY), read-only: their members follow the universe.
//   - The Book's tag column (a browser-made column) isn't here: the Book's own three lists are.
//   - An id names a value, so a renamed value is a new list; the old one's webhook waits 30 days under its id (the
//     alert app's `list_webhooks_kept`) and comes back if the value does.
import { applyClassOverrides, type OverrideMap } from "@/lib/classOverrideApply";
import { buildAutoBasketDefs, type AutoBasketDef, type AutoBasketGlobalRow, type AutoBasketRow } from "@/lib/autoBasketsCore";
import { tagKeyIndex, tagKeysBy, type TagStore } from "@/lib/tickerTagsCore";
import { isAutoListId, type SavedList } from "@shared/lists";

/** The auto lists' Discord switches: { "auto:sector:Office REITs": true, … }; off unless set. */
export const AUTO_SWITCH_KEY = "reit-viz:auto-lists";

/** The switches' pref: anything unreadable is every switch off (no Discord), never an error. */
export function readAutoSwitches(raw: string | undefined): Record<string, boolean> {
  try {
    const j = raw === undefined ? {} : JSON.parse(raw);
    const out: Record<string, boolean> = {};
    if (j && typeof j === "object" && !Array.isArray(j)) {
      for (const [k, v] of Object.entries(j as Record<string, unknown>)) if (isAutoListId(k) && v === true) out[k] = true;
    }
    return out;
  } catch {
    return {};
  }
}

const TAG_COL_ID = /^c_[a-z0-9]{3,24}$/;

/** The tag file as the tag routes read it (`ticker-tags.json`): its columns with a valid id, and their values. */
export function tagStoreOf(raw: unknown): TagStore {
  const j = (raw ?? {}) as { columns?: unknown; values?: unknown };
  const columns = (Array.isArray(j.columns) ? j.columns : [])
    .filter((c): c is TagStore["columns"][number] => !!c && typeof c === "object" && TAG_COL_ID.test(String((c as { id?: unknown }).id)) && typeof (c as { name?: unknown }).name === "string");
  const values = j.values && typeof j.values === "object" && !Array.isArray(j.values) ? (j.values as TagStore["values"]) : {};
  return { columns, values };
}

/** Where the auto baskets come from, on the server. */
export interface AutoSources {
  /** The active data mode's `tickers.json` rows (none: no upload in this mode). Throws when the file can't be read:
   *  the copy then keeps the alert app's auto lists as they are rather than delete them. */
  workbook: () => unknown[];
  /** The workbook's hidden names (`excluded-tickers.json` › workbook). */
  hidden: () => string[];
  /** The reclassifications (`classification-overrides.json`). */
  overrides: () => OverrideMap;
  /** The Global Universe's rows for the mode (joined with the alert app's listings; the file when it doesn't answer). */
  globalRecords: () => Promise<AutoBasketGlobalRow[]>;
  tags: () => TagStore;
}

const up = (s: unknown) => String(s ?? "").trim().toUpperCase();

/** The workbook's names as the browser's auto baskets read them: the hidden ones left out, the reclassifications applied
 *  as `getTickers()` applies them, then merged as `lib/autoBaskets` merges them. */
export function workbookRows(raw: unknown[], hidden: string[], overrides: OverrideMap): AutoBasketRow[] {
  const hide = new Set(hidden.map(up));
  const rows = raw.filter((r): r is AutoBasketRow => !!r && typeof r === "object" && typeof (r as { ticker?: unknown }).ticker === "string" && !!(r as { ticker: string }).ticker);
  const applied = applyClassOverrides(rows, overrides);
  return applied
    .filter((t) => !hide.has(up(t.ticker)))
    .map((t) => {
      const o = overrides[t.ticker];
      return o ? { ...t, ...o } : t;
    });
}

/** Every auto basket the server's files make, by the browser's rule. */
export async function autoBasketDefs(src: AutoSources): Promise<AutoBasketDef[]> {
  const workbook = workbookRows(src.workbook(), src.hidden(), src.overrides());
  const globalRecords = await src.globalRecords();
  const index = tagKeyIndex(globalRecords);
  return buildAutoBasketDefs({ workbook, globalRecords, tags: src.tags(), tagKeys: (row) => tagKeysBy(index, row) });
}

/** The auto baskets as lists: kind "auto", no pairs, each one's Discord switch from `switches`. */
export function autoLists(defs: AutoBasketDef[], switches: Record<string, boolean> = {}): SavedList[] {
  return defs.map((d) => ({ id: d.id, name: d.name, tickers: d.tickers, pairs: [], alerts: { enabled: switches[d.id] === true }, kind: "auto" as const }));
}
