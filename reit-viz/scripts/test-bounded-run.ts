// Group-run helpers (docs/group-scope-plan.md §2.6).
// Run from reit-viz/: npx tsx --tsconfig tsconfig.json scripts/test-bounded-run.ts
import { forEachBounded, pairCountOf, pairsOf, scopeSymbol, scopeTargets, sessionRows } from "../client/src/lib/boundedRun";
import { scannerPairRow } from "../client/src/lib/scannerPairRow";
import { runScannerPairs, scannerPairRowsInline } from "../client/src/lib/scannerPairsRun";
import { unorderedPairs } from "../client/src/lib/pairValuation";
import { abortError, untilAborted } from "../client/src/lib/sweepPool";

let fails = 0;
const check = (name: string, ok: boolean, detail: unknown = "") => {
  if (!ok) fails++;
  console.log(`${ok ? "ok  " : "FAIL"} ${name} ${detail}`);
};
const legsOf = (n: number) => Array.from({ length: n }, (_, i) => `L${i}`);

async function main() {
  // Lanes: never above the limit, every item once, slots keep input order.
  {
    let live = 0, peak = 0;
    const seen: number[] = [];
    const slots: number[] = new Array(50);
    await forEachBounded(Array.from({ length: 50 }, (_, i) => i), async (v, i) => {
      peak = Math.max(peak, ++live);
      await new Promise((r) => setTimeout(r, (v * 7) % 5));
      slots[i] = v * 2;
      seen.push(v);
      live--;
    }, { lanes: 6 });
    check("lanes capped", peak === 6, `peak ${peak}`);
    check("every item once", new Set(seen).size === 50 && seen.length === 50);
    check("slots in input order", slots.every((v, i) => v === i * 2));
  }
  // Cancel stops new work; a generator is only read as far as needed.
  {
    let pulled = 0, ran = 0;
    function* gen() { for (let i = 0; i < 1e6; i++) { pulled++; yield i; } }
    let stop = false;
    await forEachBounded(gen(), async () => { if (++ran === 10) stop = true; await Promise.resolve(); }, { lanes: 3, isCancelled: () => stop });
    check("cancel stops the run", ran < 20 && pulled < 30, `ran ${ran} pulled ${pulled}`);
  }
  // Pair order: the old nested order up to a block, every pair once past it.
  for (const n of [0, 1, 2, 5, 76, 90, 128]) {
    const legs = legsOf(n);
    const same = JSON.stringify([...pairsOf(legs)]) === JSON.stringify(unorderedPairs(legs));
    check(`pairs n=${n} match nested order`, same);
  }
  for (const n of [129, 300, 346]) {
    const seen = new Set<string>();
    let bad = 0;
    for (const [a, b] of pairsOf(legsOf(n))) {
      const k = `${a}|${b}`;
      if (a === b || seen.has(k) || seen.has(`${b}|${a}`)) bad++;
      seen.add(k);
    }
    check(`pairs n=${n} all once`, bad === 0 && seen.size === pairCountOf(n), `${seen.size} of ${pairCountOf(n)}`);
  }
  // The block walk keeps a 300-leg cache warm: count misses on a FIFO cache.
  {
    const legs = legsOf(346), cache = new Set<string>();
    let miss = 0;
    const touch = (k: string) => {
      if (cache.has(k)) return;
      miss++;
      cache.add(k);
      if (cache.size > 300) cache.delete(cache.values().next().value as string);
    };
    for (const [a, b] of pairsOf(legs)) { touch(a); touch(b); }
    check("block walk stays in a 300-leg cache", miss < 5000, `${miss} misses for ${pairCountOf(346)} pairs`);
  }
  // Symbols: workbook keeps its ticker, global goes by listing, never a row id.
  {
    check("workbook ticker", scopeSymbol({ ticker: "PLD", fdsTicker: "PLD-US", inWorkbook: true }) === "PLD");
    check("global listing", scopeSymbol({ ticker: "054052", fdsTicker: "HSBA-GB", nation: "UNITED KINGDOM" }) === "HSBA-GB");
    check("us share class", scopeSymbol({ ticker: "BRK.B", fdsTicker: "BRK.B-US", nation: "UNITED STATES" }) === "BRK.B-US");
    check("plain us", scopeSymbol({ ticker: "AAPL", fdsTicker: "AAPL-US", nation: "UNITED STATES" }) === "AAPL");
    const rows = [
      { ticker: "PLD", name: "Prologis", inWorkbook: true },
      { ticker: "O", name: "Realty Income", inWorkbook: true },
      { ticker: "054052", fdsTicker: "HSBA-GB", name: "HSBC", nation: "UNITED KINGDOM" },
      { ticker: "XLK", name: "XLK" },
    ];
    const list = (search: string, inScope: (t: string) => boolean) => scopeTargets(rows, { inScope, manual: new Set(["XLK"]), search }).map((t) => t.ticker).join(",");
    check("targets, no narrowing", list("", () => true) === "PLD,O,HSBA-GB,XLK", list("", () => true));
    check("targets, search keeps typed", list("hsb", () => true) === "HSBA-GB,XLK", list("hsb", () => true));
    check("targets, basket keeps typed", list("", (t) => t === "O") === "O,XLK", list("", (t) => t === "O"));
  }
  // Scanner pairs: the yielding path equals the plain nested loop.
  {
    const days = Array.from({ length: 400 }, (_, i) => new Date(Date.UTC(2024, 0, 1 + i)).toISOString().slice(0, 10));
    let seed = 11;
    const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
    const series = legsOf(6).map(() => {
      let p = 100;
      return days.map((time) => ({ time, value: (p *= 1 + (rnd() - 0.5) * 0.04) }));
    });
    const tickers = legsOf(6), classes = tickers.map(() => "—");
    const want = [];
    for (let a = 0; a < 6; a++) for (let b = a + 1; b < 6; b++) want.push(scannerPairRow(tickers[a], tickers[b], "—", "—", series[a], series[b]));
    const out: any[][] = new Array(6);
    await scannerPairRowsInline({ tickers, classes, prices: series }, [0, 1, 2, 3, 4], out);
    const got = out.flat();
    check("scanner pairs inline parity", JSON.stringify(got) === JSON.stringify(want), `${got.length} rows`);
    check("scanner rows are real", got.some((r) => r.n > 0));
  }
  // No usable names must end the run, not hang it (found by driving the page).
  for (const n of [0, 1]) {
    const rows = await runScannerPairs({ tickers: legsOf(n), classes: legsOf(n), prices: legsOf(n).map(() => []) });
    check(`scanner pairs n=${n} returns`, rows.length === 0);
  }
  // A basket's outside names join the run once, by listing, and search narrows them.
  {
    const wb = { ticker: "WELL", name: "Welltower", inWorkbook: true };
    const hsbc = { ticker: "054052", fdsTicker: "HSBA-GB", name: "HSBC", nation: "UNITED KINGDOM", inWorkbook: false };
    const basket = new Set(["WELL", "HSBA-GB"]);
    const opts = { inScope: (t: string) => basket.has(t.toUpperCase()), manual: new Set<string>() };
    const out = scopeTargets([wb], { ...opts, extras: [hsbc, hsbc] }).map((t) => t.ticker);
    check("basket extras join by listing, once", out.join() === "WELL,HSBA-GB", out);
    check("search narrows extras", scopeTargets([wb], { ...opts, extras: [hsbc], search: "welltower" }).length === 1);
    const global = scopeTargets([hsbc], opts).map((t) => t.ticker);
    check("a global row matches a basket by listing", global.join() === "HSBA-GB", global);
  }
  // Cancel must end the wait even though a terminated worker never answers.
  {
    const never = new Promise<number>(() => {});
    const ctl = new AbortController();
    const waiting = untilAborted(never, ctl.signal).then(() => "done", (e) => e.name);
    ctl.abort();
    check("abort settles a task that never answers", (await waiting) === "AbortError");
    const early = await untilAborted(never, ctl.signal).then(() => "done", (e) => e.name);
    check("an aborted signal settles at once", early === "AbortError");
    check("a finished task is untouched", (await untilAborted(Promise.resolve(7), new AbortController().signal)) === 7);
    const failed = await untilAborted(Promise.reject(new Error("boom")), new AbortController().signal).catch((e) => e.message);
    check("a task's own error comes through", failed === "boom");
    check("no signal passes through", (await untilAborted(Promise.resolve(1))) === 1);
    check("abortError is an AbortError", abortError().name === "AbortError");
  }
  check("session copy keeps small runs", sessionRows([1, 2], 2).length === 2);
  check("session copy drops big runs", sessionRows([1, 2, 3], 2).length === 0);

  console.log(fails ? `\n${fails} FAILED` : "\nall ok");
  process.exit(fails ? 1 : 0);
}
main();
