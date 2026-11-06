// Group scope on optimizers and screeners: listing rows and the composite kernel.
// Run from reit-viz/: npx tsx --tsconfig tsconfig.json scripts/test-opt-scope.ts
import fs from "fs";
import { compositeBuilder } from "../client/src/lib/chainLinkComposite";
import { listingPool, manualToListing, priceOnlySet, toListingRow, topByMarketCap } from "../client/src/lib/scopeListing";
import { priceSymbolOf } from "../shared/priceSymbol";
import { applyClassFilters, emptyClassFilters } from "../client/src/lib/classFilterCore";

let fails = 0;
const check = (name: string, ok: boolean, detail: unknown = "") => {
  if (!ok) fails++;
  console.log(`${ok ? "ok  " : "FAIL"} ${name} ${detail}`);
};

// The composite as Similar Setups computed it before the builder.
function oldComposite(series: { time: string; close: number }[][]) {
  const maps = series.map((pts) => {
    const m = new Map<string, number>();
    for (const p of pts) if (p.close > 0) m.set(p.time, p.close);
    return m;
  }).filter((m) => m.size > 0);
  const dateSet = new Set<string>();
  for (const m of maps) for (const t of m.keys()) dateSet.add(t);
  const times = Array.from(dateSet).sort();
  const closes: number[] = [];
  let level = 100;
  for (let k = 0; k < times.length; k++) {
    if (k > 0) {
      let sum = 0, n = 0;
      for (const m of maps) {
        const prev = m.get(times[k - 1]);
        const cur = m.get(times[k]);
        if (prev !== undefined && cur !== undefined) { sum += cur / prev - 1; n++; }
      }
      if (n > 0) level *= 1 + sum / n;
    }
    closes.push(level);
  }
  return { times, closes };
}

let seed = 11;
const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
const day = (i: number) => new Date(Date.UTC(2020, 0, 1) + i * 86400000).toISOString().slice(0, 10);

// Staggered listings, gaps, a dead name, a zero close, a repeated date.
const series = Array.from({ length: 40 }, (_, s) => {
  const start = Math.floor(rnd() * 200), end = 300 + Math.floor(rnd() * 200);
  let p = 50 + rnd() * 100;
  const pts: { time: string; close: number }[] = [];
  for (let i = start; i < end; i++) {
    p *= 1 + (rnd() - 0.5) * 0.04;
    if (rnd() < 0.05) continue;
    pts.push({ time: day(i), close: s === 7 && i % 50 === 0 ? 0 : p });
  }
  if (s === 9) pts.push({ time: pts[pts.length - 1].time, close: p * 1.01 });
  return pts;
});
series.push([]);

const want = oldComposite(series);
const b = compositeBuilder();
// Lanes finish out of turn; slots must keep the summing order.
const shuffled = series.map((_, i) => i).sort(() => rnd() - 0.5);
for (const i of shuffled) b.add(series[i], i);
const got = b.build();
check("composite dates match", JSON.stringify(got.times) === JSON.stringify(want.times), got.times.length);
check("composite bit-identical to the old loop", got.closes.every((v, i) => v === want.closes[i]), got.closes[got.closes.length - 1]);
check("composite counts usable members only", b.count() === 40, b.count());

// Listings.
const hsbc = { ticker: "054052", fdsTicker: "HSBA-GB", nation: "UNITED KINGDOM", name: "HSBC", sector: "Banks" };
const aapl = { ticker: "AAPL", fdsTicker: "AAPL-US", nation: "UNITED STATES", name: "Apple", sector: "Tech" };
const brk = { ticker: "BRK.B", fdsTicker: "BRK.B-US", nation: "UNITED STATES", name: "Berkshire", sector: "Fin" };
const realty = { ticker: "O", fdsTicker: "O-US", nation: "UNITED STATES", name: "Realty Income (file)", sector: "file sector" };
const excludedName = { ticker: "XCL", fdsTicker: "XCL-US", nation: "UNITED STATES", name: "Excluded", sector: "Tech" };
const workbook = [
  { ticker: "O", name: "Realty Income", sector: "wb sector" },
  { ticker: "VMRK", name: "Not in the file", sector: "wb sector" },
];
const pool = listingPool(workbook, [hsbc, aapl, brk, realty, excludedName], new Set(["XCL"]));
const by = new Map(pool.map((r) => [r.ticker, r]));
check("row id becomes the listing", by.has("HSBA-GB") && !by.has("054052"));
check("listing row keeps its id", by.get("HSBA-GB")?.rowId === "054052");
check("plain US name keeps its ticker", by.has("AAPL"));
check("share class uses the listing", by.has("BRK.B-US"));
check("workbook name keeps workbook classification", by.get("O")?.sector === "wb sector" && !by.get("O")?.priceOnly);
check("workbook name missing from the file still joins", !!by.get("VMRK") && !by.get("VMRK")?.priceOnly);
check("excluded names stay out", !by.has("XCL"));
check("price-only set", [...priceOnlySet(pool)].sort().join() === "AAPL,BRK.B-US,HSBA-GB");
check("listing row is idempotent", toListingRow({ ...by.get("HSBA-GB")!, inWorkbook: false }).ticker === "HSBA-GB");
check("every listing is a symbol the loaders price", pool.filter((r) => r.priceOnly).every((r) => r.ticker === (priceSymbolOf({ ticker: r.rowId, fdsTicker: r.fdsTicker, nation: r.nation }) ?? "") || `${r.ticker}-US` === r.fdsTicker));
check("old saved row id still selects its name", manualToListing(new Set(["054052"]), pool).has("HSBA-GB"));
const filters = emptyClassFilters();
filters.sector = new Set(["Banks"]);
check("class filter works on listing rows", applyClassFilters(pool as any[], filters, "", new Set()).map((r: any) => r.ticker).join() === "HSBA-GB");
check("typed listing joins the filter", applyClassFilters(pool as any[], filters, "", new Set(["AAPL"])).length === 2);

const caps = [{ ticker: "A", marketCapMM: 1 }, { ticker: "B", marketCapMM: 9 }, { ticker: "C" }];
check("top N is by market cap", topByMarketCap(caps, 1)[0].ticker === "B");
check("no N keeps the same rows", topByMarketCap(caps, null) === caps);

// Real files, when this checkout has them.
for (const file of ["client/public/data/global-universe.factset.json", "client/public/data/global-universe.json", "data/global-universe.factset.json", "data/global-universe.json"]) {
  if (!fs.existsSync(file)) continue;
  const data = JSON.parse(fs.readFileSync(file, "utf8"));
  const recs = Array.isArray(data) ? data : data.records ?? data.tickers ?? [];
  const rows = listingPool([], recs);
  const ids = rows.filter((r) => /^[0-9*]/.test(r.ticker) && r.ticker === r.rowId);
  const seen = new Set(rows.map((r) => r.ticker));
  check(`${file}: no row id left as a label`, ids.length === 0, `${rows.length} rows, ${ids.length} left: ${ids.slice(0, 5).map((r) => r.ticker).join(",")}`);
  check(`${file}: labels are unique`, seen.size === rows.length, `${rows.length - seen.size} repeats`);
}

console.log(fails ? `\n${fails} failure(s)` : "\nall checks passed");
process.exit(fails ? 1 : 0);
