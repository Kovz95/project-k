// The built-in "Book" tag column (docs/book-filter-plan.md §5.1): virtual columns in the
// tag core, matching book symbols to rows, filtering, and the write guards.
// Run from reit-viz/: npx tsx --tsconfig tsconfig.json scripts/test-book-filter.ts
import {
  activeFilterKeys,
  BOOK_TAG_COLUMN_ID,
  getTagStore,
  getUserTagStore,
  isLiveTagColumn,
  isSystemTagColumn,
  setTagGlobalIndex,
  setTagStore,
  setVirtualTagColumn,
  tagColumnValues,
  tagFilterKey,
  tagValueCounts,
  tagValueOf,
} from "../client/src/lib/tickerTagsCore";
import { applyClassFilters, deserializeClassFilters, emptyClassFilters, serializeClassFilters } from "../client/src/lib/classFilterCore";
import { bookTagValues, normalizeBook } from "../client/src/lib/bookStore";

let fails = 0;
const check = (name: string, ok: boolean, detail: unknown = "") => {
  if (!ok) fails++;
  console.log(`${ok ? "ok  " : "FAIL"} ${name} ${detail === "" ? "" : JSON.stringify(detail)}`);
};
const tickers = (rows: { ticker: string }[]) => rows.map((r) => r.ticker).join(",");

const workbook = [
  { ticker: "O", name: "Realty Income", sector: "Real Estate", subindustry: "Retail REITs" },
  { ticker: "PLD", name: "Prologis", sector: "Real Estate", subindustry: "Industrial REITs" },
  { ticker: "NNN", name: "NNN REIT", sector: "Real Estate", subindustry: "Retail REITs" },
  { ticker: "MAA", name: "Mid-America", sector: "Real Estate", subindustry: "Residential REITs" },
  { ticker: "SGRO-GB", name: "Segro", sector: "Real Estate", subindustry: "Industrial REITs" },
];
const global = [
  { ticker: "O", fdsTicker: "O-US", name: "Realty Income", sector: "Real Estate", subindustry: "Retail REITs" },
  { ticker: "PLD", fdsTicker: "PLD-US", name: "Prologis", sector: "Real Estate", subindustry: "Industrial REITs" },
  { ticker: "0B1C2D", fdsTicker: "SGRO-GB", name: "Segro", sector: "Real Estate", subindustry: "Industrial REITs" },
  { ticker: "054052", fdsTicker: "HSBA-GB", name: "HSBC", sector: "Finance", subindustry: "Banks" },
  { ticker: "MSFT", fdsTicker: "MSFT-US", name: "Microsoft", sector: "Technology", subindustry: "Software" },
];

// ── Book blob → column values ───────────────────────────────────────────────
const blob = normalizeBook({
  longs: [{ t: "o" }, { t: "PLD" }, { t: "HSBA-GB" }, { t: "msft" }],
  shorts: [{ t: "NNN" }, { t: "SPY" }, { t: "PLD" }], // PLD on both: the long wins
  mirrorTags: true, tagCol: "c_old",
});
check("normalize drops the retired mirror fields", !("mirrorTags" in blob) && !("tagCol" in blob));
check("normalize: a name sits on one side", blob.shorts.map((p) => p.t).join(",") === "NNN,SPY");
const values = bookTagValues(blob);
check("bookTagValues", JSON.stringify(values) === JSON.stringify({ O: "Long", PLD: "Long", "HSBA-GB": "Long", MSFT: "Long", NNN: "Short", SPY: "Short" }), values);

// ── A user column beside the built-in one ───────────────────────────────────
const THEME = "c_theme01";
setTagStore({ columns: [{ id: THEME, name: "Theme", createdAt: 1 }], values: { [THEME]: { O: "Net lease", NNN: "Net lease" } } }, { persist: false });
setVirtualTagColumn(BOOK_TAG_COLUMN_ID, "Book", values);
check("isSystemTagColumn", isSystemTagColumn("sys-book") && !isSystemTagColumn(THEME));
check("merged store: Book first, then the user's", getTagStore().columns.map((c) => c.id).join(",") === `sys-book,${THEME}`);
check("user store has no built-in column", getUserTagStore().columns.map((c) => c.id).join(",") === THEME && !getUserTagStore().values[BOOK_TAG_COLUMN_ID]);
check("Book column is live", isLiveTagColumn(BOOK_TAG_COLUMN_ID));
check("Book values", tagColumnValues(BOOK_TAG_COLUMN_ID).join(",") === "Long,Short");

// Saving a store that carries a sys- column (a merged copy by mistake) drops it.
setTagStore({ ...getTagStore() }, { persist: false });
check("setTagStore drops sys- columns from the user store", !getUserTagStore().columns.some((c) => isSystemTagColumn(c.id)) && !getUserTagStore().values[BOOK_TAG_COLUMN_ID]);
check("…and the built-in column survives it", isLiveTagColumn(BOOK_TAG_COLUMN_ID) && tagValueOf("O", BOOK_TAG_COLUMN_ID) === "Long");

// ── Matching before the Global file loads (raw symbols) ─────────────────────
check("workbook ticker matches", tagValueOf(workbook[0], BOOK_TAG_COLUMN_ID) === "Long");
check("short matches", tagValueOf(workbook[2], BOOK_TAG_COLUMN_ID) === "Short");
check("a name not in the book", tagValueOf(workbook[3], BOOK_TAG_COLUMN_ID) === undefined);

// ── After the Global file loads: Global rows by id, listing and price symbol ─
setTagGlobalIndex(global);
check("Global row by id (MSFT)", tagValueOf(global[4], BOOK_TAG_COLUMN_ID) === "Long");
check("Global row picked by its listing (HSBA-GB → id 054052)", tagValueOf(global[3], BOOK_TAG_COLUMN_ID) === "Long");
check("Global row id lookup alone (054052)", tagValueOf("054052", BOOK_TAG_COLUMN_ID) === "Long");
check("workbook row still matches after re-keying", tagValueOf(workbook[0], BOOK_TAG_COLUMN_ID) === "Long" && tagValueOf(global[0], BOOK_TAG_COLUMN_ID) === "Long");
check("Segro (not in the book) stays out", tagValueOf(workbook[4], BOOK_TAG_COLUMN_ID) === undefined && tagValueOf(global[2], BOOK_TAG_COLUMN_ID) === undefined);
check("SPY (a short) matches no row: NNN is the only short found", [...workbook, ...global].filter((r) => tagValueOf(r, BOOK_TAG_COLUMN_ID) === "Short").map((r) => r.ticker).join(",") === "NNN");
check("counts over the workbook", JSON.stringify(tagValueCounts(workbook, BOOK_TAG_COLUMN_ID)) === JSON.stringify({ Long: 2, Short: 1 }));

// ── Filtering ───────────────────────────────────────────────────────────────
const BOOK = tagFilterKey(BOOK_TAG_COLUMN_ID);
const fLong = { ...emptyClassFilters(), [BOOK]: new Set(["Long"]) } as any;
const fShort = { ...emptyClassFilters(), [BOOK]: new Set(["Short"]) } as any;
const fBoth = { ...emptyClassFilters(), [BOOK]: new Set(["Long", "Short"]) } as any;
check("activeFilterKeys keeps tag:sys-book", activeFilterKeys(fLong).includes(BOOK));
check("Book = Long", tickers(applyClassFilters(workbook as any, fLong, "", new Set())) === "O,PLD");
check("Book = Short", tickers(applyClassFilters(workbook as any, fShort, "", new Set())) === "NNN");
check("Book = Long + Short = the whole book", tickers(applyClassFilters(workbook as any, fBoth, "", new Set())) === "O,PLD,NNN");
const fAnd = { ...fBoth, subindustry: new Set(["Retail REITs"]) } as any;
check("AND with a Subindustry filter", tickers(applyClassFilters(workbook as any, fAnd, "", new Set())) === "O,NNN");
const fAnd2 = { ...fLong, [tagFilterKey(THEME)]: new Set(["Net lease"]) } as any;
check("AND with a user tag column", tickers(applyClassFilters(workbook as any, fAnd2, "", new Set())) === "O");
check("Global rows filter too", tickers(applyClassFilters(global as any, fLong, "", new Set())) === "O,PLD,054052,MSFT");
const round = deserializeClassFilters(serializeClassFilters(fBoth) as any) as any;
check("the Book filter survives save / restore", round[BOOK] instanceof Set && [...round[BOOK]].sort().join(",") === "Long,Short");

// ── The book changes ────────────────────────────────────────────────────────
setVirtualTagColumn(BOOK_TAG_COLUMN_ID, "Book", { ...values, MAA: "Long" });
check("a new long shows at once", tickers(applyClassFilters(workbook as any, fLong, "", new Set())) === "O,PLD,MAA");

// ── An empty book removes the column; a saved filter is ignored, not "nothing" ─
setVirtualTagColumn(BOOK_TAG_COLUMN_ID, "Book", {});
check("empty book: column gone", !isLiveTagColumn(BOOK_TAG_COLUMN_ID) && !getTagStore().columns.some((c) => c.id === BOOK_TAG_COLUMN_ID));
check("empty book: saved filter ignored", !activeFilterKeys(fLong).includes(BOOK) && applyClassFilters(workbook as any, fLong, "", new Set()).length === workbook.length);
check("user column untouched", getTagStore().columns.map((c) => c.id).join(",") === THEME && tagValueOf("O", THEME) === "Net lease");
check("non-sys ids refused", (setVirtualTagColumn("c_hack01", "Hack", { O: "x" }), !isLiveTagColumn("c_hack01")));

console.log(fails ? `\n${fails} FAILED` : "\nall passed");
process.exit(fails ? 1 : 0);
