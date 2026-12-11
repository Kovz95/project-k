// Breadth's universes (docs/breadth-universe-plan.md §3): which names a
// Universe key stands for, the page's own groups, and the viz → alert-symbol
// lookup the server action runs before GetBreadth.
// Run: npx tsx --test scripts/breadth-universe.test.ts
import test from "node:test";
import assert from "node:assert/strict";
import {
  bookTickers,
  customGroups,
  resolveUniverse,
  tagColumns,
  universeFromParam,
} from "@/stock-alerts/viz/breadth/universe";
import { alertSymbolFor } from "../server/stockAlerts/vizActions/breadth-symbols";
import { matchTickers } from "../server/stockAlerts/vizActions/alert-symbols";
import { setYahooSymbolAlias } from "../server/yahooPrices";
import type { Basket } from "@/lib/useBaskets";

const basket = (id: string, name: string, tickers: string[]): Basket => ({
  id,
  name,
  tickers,
  createdAt: 0,
  updatedAt: 0,
  weighting: "equal",
  rebalance: "none",
  customWeights: {},
  volLookback: 60,
});

const BASKETS: Basket[] = [
  basket("b1", "Net lease", ["o", "NNN", "ADC", "O"]),
  basket("auto:sub:Apartment", "Auto Sub: Apartment", ["EQR", "AVB", "UDR"]),
  basket("auto:tag:theme:AI", "Auto Tag: Theme › AI", ["DLR", "EQIX"]),
  basket("auto:tag:theme:Rates", "Auto Tag: Theme › Rates", ["O"]),
  basket("auto:tag:sys-book:Long", "Auto Tag: Book › Long", ["O"]),
  basket("auto:tag:c:x:y:a:b", "Auto Tag: Odd › a:b", ["X"]),
];
const BOOK = { longs: [{ t: "O" }, { t: "EQR" }], shorts: [{ t: "SPG" }, { t: "O" }] };

test("resolveUniverse: all names, the book's sides, a basket, a deleted one", () => {
  assert.equal(resolveUniverse("", BASKETS, BOOK, true).tickers, undefined);
  assert.deepEqual(resolveUniverse("book:all", BASKETS, BOOK, true).tickers, ["O", "EQR", "SPG"]);
  assert.deepEqual(resolveUniverse("book:long", BASKETS, BOOK, true).tickers, ["O", "EQR"]);
  assert.deepEqual(resolveUniverse("book:short", BASKETS, BOOK, true), { key: "book:short", label: "Long/Short Book · Shorts", tickers: ["SPG", "O"], state: "ok" });
  const nl = resolveUniverse("basket:b1", BASKETS, BOOK, true);
  assert.deepEqual([nl.label, nl.tickers, nl.state], ["Net lease", ["O", "NNN", "ADC"], "ok"]);
  assert.equal(resolveUniverse("basket:auto:sub:Apartment", BASKETS, BOOK, true).label, "Apartment");
  const gone = resolveUniverse("basket:zzz", BASKETS, BOOK, true);
  assert.deepEqual([gone.tickers, gone.state], [undefined, "missing"]);
  assert.equal(resolveUniverse("basket:zzz", BASKETS, BOOK, false).state, "loading");
});

test("universeFromParam: links from Baskets and the Book", () => {
  assert.equal(universeFromParam(null), null);
  assert.equal(universeFromParam("book"), "book:all");
  assert.equal(universeFromParam("book:short"), "book:short");
  assert.equal(universeFromParam("basket:b1"), "basket:b1");
  assert.equal(universeFromParam("all"), "");
  assert.equal(universeFromParam("nonsense"), null);
});

test("tagColumns: one column per tag, its values as groups (ids with colons too)", () => {
  const cols = tagColumns(BASKETS);
  assert.deepEqual(cols.map((c) => [c.id, c.name, c.values.map((v) => v.value)]), [
    ["sys-book", "Book", ["Long"]],
    ["c:x:y", "Odd", ["a:b"]],
    ["theme", "Theme", ["AI", "Rates"]],
  ]);
});

test("customGroups: book side, a tag column, the saved baskets", () => {
  assert.deepEqual(customGroups("book_side", BASKETS, BOOK, ""), [
    { name: "Long", tickers: ["O", "EQR"] },
    { name: "Short", tickers: ["SPG", "O"] },
  ]);
  assert.deepEqual(customGroups("tag", BASKETS, BOOK, "theme").map((g) => g.name), ["AI", "Rates"]);
  assert.deepEqual(customGroups("tag", BASKETS, BOOK, "nope"), []);
  assert.deepEqual(customGroups("baskets", BASKETS, BOOK, ""), [{ name: "Net lease", tickers: ["O", "NNN", "ADC"] }]);
  assert.deepEqual(bookTickers({ longs: [], shorts: [] }, "all"), []);
});

test("alertSymbolFor: viz tickers → the alert database's symbols", () => {
  const known = new Set(["O", "VMRK", "EQR", "BRK-B", "INVE-B.ST", "0700.HK", "RY.TO", "HSBA.L", "AGUAS-A.SN", "BRD.BU", "CAR-UN.TO", "RELIANCE.BO", "ISB.IC", "005930.KS"]);
  setYahooSymbolAlias((s) => ({ "054052": "HSBA-GB", "*RY": "RY-CA" } as Record<string, string>)[s] ?? s);
  const look = (t: string) => alertSymbolFor(t, known);
  assert.deepEqual(look("O"), { symbol: "O", tried: "O" });
  // A retired ticker reads as its successor, as on Charts (EQR → VMRK).
  assert.equal(look("EQR").symbol, "VMRK");
  assert.equal(look("BRK.B").symbol, "BRK-B");
  assert.equal(look("BRK.B-US").symbol, "BRK-B");
  assert.equal(look("INVE.B-SE").symbol, "INVE-B.ST");
  assert.equal(look("700-HK").symbol, "0700.HK");
  // Global Universe ids go through the alias first.
  assert.equal(look("054052").symbol, "HSBA.L");
  assert.equal(look("*RY").symbol, "RY.TO");
  // FactSet listings through the Global Universe's join (shared/alertSymbols
  // fdsToAlertSymbols), in the spellings migration 021 gave the alert database.
  assert.equal(look("AGUAS.A-CL").symbol, "AGUAS-A.SN");
  assert.equal(look("CAR.UT-CA").symbol, "CAR-UN.TO");
  assert.equal(look("500325-IN").symbol, "RELIANCE.BO");
  assert.equal(look("ISB-IS").symbol, "ISB.IC");
  // Yahoo symbols, and an added Korean row (its id is the alert listing).
  assert.equal(look("AGUAS-A.SN").symbol, "AGUAS-A.SN");
  assert.equal(look("CAR-UN.TO").symbol, "CAR-UN.TO");
  assert.equal(look("500325.BO").symbol, "RELIANCE.BO");
  assert.equal(look("BRD.RO").symbol, "BRD.BU");
  assert.equal(look("005930.KS").symbol, "005930.KS");
  // Not held: null, with the spelling it was looked up as.
  assert.deepEqual(look("AVB"), { symbol: null, tried: "AVB" });
  assert.deepEqual(look("LABS-GB"), { symbol: null, tried: "LABS.L" });
  setYahooSymbolAlias((s) => s);
});

test("matchTickers: a list for the Scanner keeps its order, once each, and names what it can't find", () => {
  const known = new Set(["PLD", "ADC", "BRK-B"]);
  assert.deepEqual(matchTickers(["adc", " PLD", "BRK.B", "ADC", "", "AVB"], known), {
    matched: [
      { ticker: "ADC", symbol: "ADC" },
      { ticker: "PLD", symbol: "PLD" },
      { ticker: "BRK.B", symbol: "BRK-B" },
    ],
    unmatched: [{ ticker: "AVB", tried: "AVB" }],
  });
  // An empty alert database matches nobody, rather than everybody.
  assert.equal(matchTickers(["PLD"], new Set()).matched.length, 0);
});
