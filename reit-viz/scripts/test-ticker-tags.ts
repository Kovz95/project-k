// Custom tag columns (docs/custom-tags-plan.md): keys, lookups and filter matching.
// Run from reit-viz/: npx tsx --tsconfig tsconfig.json scripts/test-ticker-tags.ts
import {
  activeFilterKeys,
  filterValueOf,
  getTagStore,
  setTagGlobalIndex,
  setTagStore,
  tagFilterKey,
  tagKeyOf,
  tagKeysOf,
  tagSearchText,
  tagValueCounts,
  tagValueOf,
  tagValuesOf,
} from "../client/src/lib/tickerTagsCore";
import { applyClassFilters, deserializeClassFilters, emptyClassFilters, hasClassFilters, matchesClassFilters, serializeClassFilters } from "../client/src/lib/classFilterCore";
import { applyScope, levelOptions, mergeScopePool } from "../client/src/lib/groupScope";
import { filterTickersByClassification } from "../client/src/lib/filterTickersByClassification";

let fails = 0;
const check = (name: string, ok: boolean, detail: unknown = "") => {
  if (!ok) fails++;
  console.log(`${ok ? "ok  " : "FAIL"} ${name} ${detail === "" ? "" : JSON.stringify(detail)}`);
};

const workbook = [
  { ticker: "EXR", name: "Extra Space", sector: "Real Estate", subindustry: "Self-Storage REITs" },
  { ticker: "SGRO-GB", name: "Segro", sector: "Real Estate", subindustry: "Industrial REITs" },
  { ticker: "VMRK", name: "Not in global", sector: "Real Estate", subindustry: "Office REITs" },
  { ticker: "PLD", name: "Prologis", sector: "Real Estate", subindustry: "Industrial REITs" },
];
const global = [
  { ticker: "EXR", fdsTicker: "EXR-US", name: "Extra Space", sector: "Real Estate", subindustry: "Self-Storage REITs" },
  { ticker: "0B1C2D", fdsTicker: "SGRO-GB", name: "Segro", sector: "Real Estate", subindustry: "Industrial REITs" },
  { ticker: "054052", fdsTicker: "HSBA-GB", name: "HSBC", sector: "Finance", subindustry: "Banks" },
  { ticker: "NVDA", fdsTicker: "NVDA-US", name: "NVIDIA", sector: "Technology", subindustry: "Semis" },
  { ticker: "PLD", fdsTicker: "PLD-US", name: "Prologis", sector: "Real Estate", subindustry: "Industrial REITs" },
];

// ── Keys before the Global index loads: the ticker itself ──
check("key before index = ticker", tagKeyOf({ ticker: "sgro-gb" }) === "SGRO-GB");

setTagGlobalIndex(global);

// ── Keys: Global row id when the company is in the Global file, else the workbook ticker ──
check("key: workbook US name → row id (same symbol)", tagKeyOf({ ticker: "EXR" }) === "EXR");
check("key: workbook listing name → global row id", tagKeyOf({ ticker: "SGRO-GB" }) === "0B1C2D");
check("key: global row → its row id", tagKeyOf(global[1]) === "0B1C2D");
check("key: global-only row id", tagKeyOf(global[2]) === "054052");
check("key: listing string → row id", tagKeyOf("HSBA-GB") === "054052");
check("key: workbook name not in global → ticker", tagKeyOf({ ticker: "VMRK" }) === "VMRK");
check("keys: saved key first, then ticker, listing", JSON.stringify(tagKeysOf(global[1])) === JSON.stringify(["0B1C2D", "SGRO-GB"]));

// ── Store + lookups ──
const THEME = "c_theme01";
const BOOK = "c_book001";
setTagStore(
  {
    columns: [
      { id: THEME, name: "Theme", createdAt: 1 },
      { id: BOOK, name: "Book", createdAt: 2 },
    ],
    values: {
      [THEME]: { "0B1C2D": "Logistics", PLD: "Logistics", NVDA: "AI", "054052": "Banks UK" },
      // A value saved under the listing (before the index loaded) is still found.
      [BOOK]: { "SGRO-GB": "Long", EXR: "Short" },
    },
  },
  { persist: false },
);
check("lookup: workbook row finds the row-id value", tagValueOf({ ticker: "SGRO-GB" }, THEME) === "Logistics");
check("lookup: global row finds it too (sync)", tagValueOf(global[1], THEME) === "Logistics");
check("lookup: value under listing found from the global row", tagValueOf(global[1], BOOK) === "Long");
check("lookup: value under listing found from the workbook row", tagValueOf({ ticker: "SGRO-GB" }, BOOK) === "Long");
check("lookup: untagged → undefined", tagValueOf({ ticker: "VMRK" }, THEME) === undefined);
check("values: column order", JSON.stringify(tagValuesOf({ ticker: "SGRO-GB" }).map((t) => t.value)) === JSON.stringify(["Logistics", "Long"]));
check("search text lower-cased", tagSearchText(global[3]) === "ai");
check("filterValueOf: class key", filterValueOf(workbook[0], "subindustry") === "Self-Storage REITs");
check("filterValueOf: tag key", filterValueOf(workbook[3], tagFilterKey(THEME)) === "Logistics");
check("counts over a list", JSON.stringify(tagValueCounts(global, THEME)) === JSON.stringify({ Logistics: 2, "Banks UK": 1, AI: 1 }));

// ── ClassFilters (classFilterCore) ──
const f = { ...emptyClassFilters(), [tagFilterKey(THEME)]: new Set(["Logistics"]) } as any;
check("hasClassFilters sees a tag pick", hasClassFilters(f));
check("matchesClassFilters: tag match", matchesClassFilters(workbook[3], f) && !matchesClassFilters(workbook[0], f));
check("applyClassFilters: tag only", JSON.stringify(applyClassFilters(workbook as any, f, "", new Set()).map((r) => r.ticker)) === JSON.stringify(["SGRO-GB", "PLD"]));
const f2 = { ...f, subindustry: new Set(["Industrial REITs"]), [tagFilterKey(BOOK)]: new Set(["Long"]) } as any;
check("AND across tag columns + levels", JSON.stringify(applyClassFilters(workbook as any, f2, "", new Set()).map((r) => r.ticker)) === JSON.stringify(["SGRO-GB"]));
check("search matches tag text", JSON.stringify(applyClassFilters(global as any, emptyClassFilters(), "banks uk", new Set()).map((r) => r.ticker)) === JSON.stringify(["054052"]));
const round = deserializeClassFilters(JSON.parse(JSON.stringify(serializeClassFilters(f2))));
check("serialize → deserialize keeps tag picks", (round as any)[tagFilterKey(BOOK)]?.has("Long") && round.subindustry.has("Industrial REITs"));
check("removed column: filter ignored", activeFilterKeys({ [tagFilterKey("c_gone001")]: new Set(["x"]) }).length === 0);
check("removed column: rows not emptied", applyClassFilters(workbook as any, { ...emptyClassFilters(), [tagFilterKey("c_gone001")]: new Set(["x"]) } as any, "", new Set()).length === workbook.length);

// ── Group scope (groupScope) ──
const pool = mergeScopePool("global", workbook as any, global as any);
const sel = { filters: { [tagFilterKey(THEME)]: new Set(["Logistics"]) } as any, nations: new Set<string>(), exchanges: new Set<string>(), manual: new Set<string>(), limit: null, start: "blank" as const };
const members = applyScope(pool, sel).map((r) => r.ticker).sort();
check("applyScope: global pool by tag (workbook + global rows)", JSON.stringify(members) === JSON.stringify(["PLD", "SGRO-GB"]), members);
check("applyScope: a tag pick counts as a pick on a blank start", members.length === 2);
const opts = levelOptions(pool, { ...sel, filters: { sector: new Set(["Finance"]) } as any }, tagFilterKey(THEME));
check("levelOptions: tag values narrowed by another level", JSON.stringify(opts) === JSON.stringify({ "Banks UK": 1 }), opts);

// ── filterTickersByClassification ──
const ft = filterTickersByClassification(workbook, { [tagFilterKey(BOOK)]: new Set(["Short"]) }, "", null).map((r) => r.ticker);
check("filterTickersByClassification: tag", JSON.stringify(ft) === JSON.stringify(["EXR"]), ft);

// ── Speed: 9.4k rows, two tag filters ──
const big = Array.from({ length: 9400 }, (_, i) => ({ ticker: `T${i}`, fdsTicker: `T${i}-US`, sector: i % 2 ? "A" : "B" }));
setTagGlobalIndex(big);
const vals: Record<string, string> = {};
for (let i = 0; i < 9400; i += 3) vals[`T${i}`] = i % 2 ? "x" : "y";
setTagStore({ columns: getTagStore().columns, values: { [THEME]: vals } }, { persist: false });
const t0 = performance.now();
const hits = applyClassFilters(big as any, { ...emptyClassFilters(), sector: new Set(["A"]), [tagFilterKey(THEME)]: new Set(["x"]) } as any, "", new Set());
const ms = performance.now() - t0;
check(`speed: 9.4k rows filtered in ${ms.toFixed(1)} ms`, ms < 150 && hits.length > 0, hits.length);

console.log(fails ? `\n${fails} FAILED` : "\nall passed");
process.exit(fails ? 1 : 0);
