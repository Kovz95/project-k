// Price symbol rule over every Global Universe row, in both data modes
// (docs/group-scope-plan.md §2.1). Run from reit-viz/: npx tsx scripts/test-price-symbol.ts
import fs from "fs";
import { priceSymbolOf, needsPriceAlias, displaySymbolOf } from "../shared/priceSymbol";
import { yahooSymbolCandidates, isYahooMappable, resolvePriceSymbol } from "../server/yahooPrices";
import { installYahooSymbolAliases, fetchSymbolFor } from "../server/advNightly";

let fails = 0;
const check = (name: string, ok: boolean, detail = "") => {
  if (!ok) fails++;
  console.log(`${ok ? "ok  " : "FAIL"} ${name}${detail ? ` ${detail}` : ""}`);
};

const KNOWN: [string, string, string, string | null][] = [
  // id, fds, nation, expected internal symbol
  ["054052", "HSBA-GB", "UNITED KINGDOM", "HSBA-GB"],
  ["7203", "7203-JP", "JAPAN", "7203-JP"],
  ["*RY", "RY-CA", "CANADA", "RY-CA"],
  ["*BAM", "BAM-CA", "UNITED STATES", "BAM-CA"],
  ["BRK.B", "BRK.B-US", "UNITED STATES", "BRK.B-US"],
  ["AAPL", "AAPL-US", "UNITED STATES", "AAPL"],
  ["ARM", "ARM-US", "UNITED KINGDOM", "ARM-US"],
];
for (const [ticker, fdsTicker, nation, want] of KNOWN) {
  check(`rule ${ticker}`, priceSymbolOf({ ticker, fdsTicker, nation }) === want, `-> ${priceSymbolOf({ ticker, fdsTicker, nation })}`);
}
check("ARM needs no alias", !needsPriceAlias({ ticker: "ARM", fdsTicker: "ARM-US", nation: "UNITED KINGDOM" }));
check("BRK.B needs an alias", needsPriceAlias({ ticker: "BRK.B", fdsTicker: "BRK.B-US", nation: "UNITED STATES" }));
check("display HSBC", displaySymbolOf({ ticker: "054052", fdsTicker: "HSBA-GB", nation: "UNITED KINGDOM" }) === "HSBA-GB");
check("display AAPL", displaySymbolOf({ ticker: "AAPL", fdsTicker: "AAPL-US", nation: "UNITED STATES" }) === "AAPL");

for (const file of ["global-universe.json", "global-universe.factset.json"]) {
  const rows: any[] = JSON.parse(fs.readFileSync(`client/public/data/${file}`, "utf8")).records;
  const noSym = rows.filter((r) => !fetchSymbolFor(r));
  const noPlainBad = rows.filter((r) => {
    const s = fetchSymbolFor(r);
    return s && (/^\*/.test(s) || (!/-[A-Z]{2}$/.test(s) && /^\d/.test(s)));
  });
  check(`${file}: ${rows.length} rows`, rows.length === 9414);
  // At most the 14 there were when this was written (universe refreshes have mapped some since): each one a code the
  // mapper rejects, never a row it could map but didn't.
  check(`${file}: unmappable only`, noSym.length <= 14 && noSym.every((r) => !isYahooMappable(r.fdsTicker)), `${noSym.length}`);
  check(`${file}: no id reaches a price source`, noPlainBad.length === 0, noPlainBad.slice(0, 3).map((r) => r.ticker).join(" "));
  const aliases = rows.filter(needsPriceAlias).length;
  const usKeysKept = rows.filter((r) => /-US$/.test(r.fdsTicker) && !String(r.ticker).includes(".") && r.nation === "UNITED STATES" && priceSymbolOf(r) !== r.ticker);
  check(`${file}: plain US cache keys unchanged`, usKeysKept.length === 0, `${aliases} aliases`);
}

installYahooSymbolAliases();
for (const [id, want] of [["054052", "HSBA-GB"], ["*RY", "RY-CA"], ["BRK.B", "BRK.B-US"], ["AAPL", "AAPL"], ["XLK", "XLK"], ["WELL", "WELL"], ["HSBA-GB", "HSBA-GB"]] as const) {
  check(`resolve ${id}`, resolvePriceSymbol(id) === want, `-> ${resolvePriceSymbol(id)}`);
}
check("yahoo form HSBC", yahooSymbolCandidates("054052")[0] === "HSBA.L", yahooSymbolCandidates("054052")[0]);
check("yahoo form BRK.B", yahooSymbolCandidates("BRK.B")[0] === "BRK-B", yahooSymbolCandidates("BRK.B")[0]);

console.log(fails ? `\n${fails} FAILED` : "\nall passed");
process.exit(fails ? 1 : 0);
