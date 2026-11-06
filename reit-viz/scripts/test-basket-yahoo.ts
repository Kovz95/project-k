// Yahoo basket members (docs/group-scope-plan.md §2.5).
// Run from reit-viz/: npx tsx --tsconfig tsconfig.json scripts/test-basket-yahoo.ts [--bench]
import { computeBasketIndex, DenseSeries, type MemberSeries } from "../server/basketIndex";
import { capWeightNote, yahooMemberSeries } from "../server/basketYahoo";
import { basketSymbolOf, basketSymbolsOf, coverageLine, withBasketSymbols } from "../client/src/lib/basketMembers";
import type { YahooPriceData } from "../server/yahooPrices";

let fails = 0;
const check = (name: string, ok: boolean, detail: unknown = "") => {
  if (!ok) fails++;
  console.log(`${ok ? "ok  " : "FAIL"} ${name} ${detail}`);
};
const near = (a: number | undefined, b: number) => a !== undefined && Math.abs(a - b) < 1e-9;

const axis = ["2024-01-02", "2024-01-03", "2024-01-04", "2024-01-05", "2024-01-08"];
const idx = new Map(axis.map((d, i) => [d, i]));
const bar = (over: Partial<YahooPriceData>): YahooPriceData => ({
  ticker: "X", dates: [], opens: [], highs: [], lows: [], closes: [], adjCloses: [], volumes: [], fetchedAt: "", ...over,
});

// Local session on a day the axis doesn't have; it must not shift other bars.
const y = bar({
  dates: ["2024-01-02", "2024-01-03", "2024-01-03b", "2024-01-05"],
  opens: [10, 11, 11, 12], highs: [10.5, 11.5, 11.5, 12.5], lows: [9.5, 10.5, 10.5, 11.5],
  closes: [10, 11, 11, 12], adjCloses: [9, 9.9, 9.9, 12], volumes: [100, 200, 200, 300],
});
const m = yahooMemberSeries("HSBA-GB", y, idx, axis.length)!;
check("close is adjusted", near(m.close.get(0), 9) && near(m.close.get(3), 12));
check("ohlc scale with the adjustment", near(m.open!.get(0), 9) && near(m.high!.get(0), 9.45) && near(m.low!.get(0), 8.55));
check("volume is raw", m.vol!.get(1) === 200);
check("axis gap stays empty", m.close.get(2) === undefined && m.close.size === 3);

const dead = bar({
  dates: axis, opens: [5, 5, 5, 5, 5], highs: [5, 5, 5, 5, 5], lows: [5, 5, 5, 5, 5],
  closes: [5, 5, 5, 5, 5], adjCloses: [5, 5, 5, 5, 5], volumes: [10, 10, 0, 0, 0],
});
check("dead tail is cut", yahooMemberSeries("D", dead, idx, 5)!.close.size === 2);
check("nothing on the axis is null", yahooMemberSeries("Z", bar({ dates: ["1999-01-01"], closes: [1], volumes: [1] }), idx, 5) === null);

// A Yahoo-only basket prices, and a mixed one chains.
const wb = (t: string, vals: (number | null)[]): MemberSeries => ({ ticker: t, close: new DenseSeries(vals, vals.length) });
const yo = (t: string, vals: number[]) =>
  yahooMemberSeries(t, bar({ dates: axis, opens: vals, highs: vals, lows: vals, closes: vals, adjCloses: vals, volumes: vals.map(() => 1) }), idx, 5)!;
const only = computeBasketIndex({ tickers: ["A-GB", "B-JP"] }, [yo("A-GB", [10, 11, 12, 13, 14]), yo("B-JP", [20, 20, 20, 20, 20])], axis);
check("yahoo-only basket has bars", only.bars.length === 5 && near(only.bars[0].close, 100));
check("equal weight chain", near(only.bars[1].close, 105));
const mixed = computeBasketIndex({ tickers: ["O", "A-GB"] }, [wb("O", [50, 50, 50, 50, 50]), yo("A-GB", [10, 11, 12, 13, 14])], axis);
check("mixed basket equals the same data all-workbook", near(mixed.bars[1].close, 105));

check("no note when caps exist", capWeightNote([{ ticker: "A", cap: new Map([[0, 1]]) }]) === null);
check("all equal note", /equal weight/.test(capWeightNote([{ ticker: "A" }, { ticker: "B" }]) ?? ""));
check("partial note", /1 of 2/.test(capWeightNote([{ ticker: "A", cap: new Map([[0, 1]]) }, { ticker: "B" }]) ?? ""));

// Symbols a basket stores.
check("listing stored for a row id", basketSymbolOf({ ticker: "054052", fdsTicker: "HSBA-GB", nation: "UNITED KINGDOM" }) === "HSBA-GB");
check("plain US stays bare", basketSymbolOf({ ticker: "AAPL", fdsTicker: "AAPL-US", nation: "UNITED STATES" }) === "AAPL");
check("workbook wins", basketSymbolOf({ ticker: "VMRK", fdsTicker: "X-GB", inWorkbook: true }) === "VMRK");
check("workbook row with no fds", basketSymbolOf({ ticker: "O" }) === "O");
const pool = withBasketSymbols([{ ticker: "054052", fdsTicker: "HSBA-GB", nation: "UNITED KINGDOM" }]);
check("mapping is idempotent", basketSymbolOf(pool[0]) === "HSBA-GB" && pool[0].globalId === "054052");
check("dedupes", basketSymbolsOf([{ ticker: "054052", fdsTicker: "HSBA-GB" }, { ticker: "HSBA-GB" }]).symbols.length === 1);

check("silent when all workbook", coverageLine({ requested: 2, workbook: 2, yahoo: [], unpriced: [], pending: [], weightNote: null }) === null);
check("says what it priced", /Priced 2 of 3/.test(coverageLine({ requested: 3, workbook: 1, yahoo: ["A"], unpriced: ["B"], pending: [], weightNote: null }) ?? ""));

if (process.argv.includes("--bench")) {
  const n = 6800;
  const dates = Array.from({ length: n }, (_, i) => new Date(946684800000 + i * 86400000).toISOString().slice(0, 10));
  for (const names of [300, 1500]) {
    const ms: MemberSeries[] = [];
    for (let k = 0; k < names; k++) {
      let p = 100;
      const v = Array.from({ length: n }, (_, i) => (i < (k * 3) % 3000 ? null : (p *= 1 + (Math.sin(i * (k + 1)) / 100))));
      ms.push({ ticker: `T${k}`, close: new DenseSeries(v, n) });
    }
    const t0 = Date.now();
    computeBasketIndex({ tickers: ms.map((m) => m.ticker), rebalance: "monthly" }, ms, dates);
    console.log(`bench ${names} names x ${n} dates, monthly: ${Date.now() - t0} ms`);
  }
}

console.log(fails ? `${fails} FAILED` : "all passed");
process.exit(fails ? 1 : 0);
