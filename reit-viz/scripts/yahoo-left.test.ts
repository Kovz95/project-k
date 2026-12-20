// Step 8 part 1 of docs/one-price-source-plan.md: the ledger of what still reaches Yahoo (server/yahooLedger.ts).
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  checkYahooLedgerOnFmp, flushYahooLedger, fmpCandidates, noteYahoo, noteYahooForced, noteYahooSearch, seedYahooLedger,
  setYahooLedger, yahooKind, yahooLedger, yahooLeftReport,
} from "../server/yahooLedger";

const scratch = () => fs.mkdtempSync(path.join(os.tmpdir(), "yahoo-left-"));

test("a use counts only while its switch is on, and the ledger is kept on disk", () => {
  const dir = scratch();
  let store = false, hourly = true;
  try {
    setYahooLedger({ dir, active: (u) => (u === "hourly" ? hourly : store) });
    noteYahoo("daily", "^ftse");
    noteYahoo("hourly", "^FTSE");
    noteYahooForced("extension", "ABC");
    noteYahooSearch(true);
    let l = yahooLedger()!;
    assert.deepEqual(Object.keys(l.names), ["^FTSE"]);
    assert.deepEqual([l.names["^FTSE"].daily, l.names["^FTSE"].hourly], [undefined, 1]);
    assert.deepEqual([l.forced, l.searches], [{}, { asked: 0, withYahooHits: 0 }]);
    store = true;
    noteYahoo("daily", "^FTSE");
    noteYahoo("daily", "^FTSE");
    noteYahoo("quote", "EURGBP=X");
    noteYahooForced("extension", "ABC");
    noteYahooForced("extension", "abc");
    noteYahooSearch(false);
    noteYahooSearch(true);
    flushYahooLedger();
    setYahooLedger({ dir, active: () => false }); // read again from disk
    l = yahooLedger()!;
    assert.deepEqual([l.names["^FTSE"].daily, l.names["^FTSE"].hourly, l.names["EURGBP=X"].quote], [2, 1, 1]);
    assert.deepEqual(l.forced.extension, { asks: 2, names: ["ABC"] });
    assert.deepEqual(l.searches, { asked: 2, withYahooHits: 1 });
    setYahooLedger(null);
    noteYahoo("daily", "XYZ"); // off: a no-op
    assert.equal(yahooLedger(), null);
  } finally {
    setYahooLedger(null);
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("seeding: Yahoo files written since the switch, of names the store doesn't hold, once", () => {
  const root = scratch();
  const dir = path.join(root, "bars"), daily = path.join(root, "yahoo-cache"), hourly = path.join(root, "intraday-store");
  fs.mkdirSync(daily); fs.mkdirSync(hourly);
  const at = (f: string, ms: number) => { fs.writeFileSync(f, "{}"); fs.utimesSync(f, ms / 1000, ms / 1000); };
  const since = Date.parse("2026-12-19T03:46:00Z"), after = since + 3600_000, before = since - 3600_000;
  at(path.join(daily, "^FTSE.json"), after);
  at(path.join(daily, "AAPL.json"), after); // held: the price extension or a comparison wrote it
  at(path.join(daily, "^N225.json"), before); // before the switch: the store may answer it since
  at(path.join(daily, "_misses.json"), after);
  at(path.join(hourly, "^N225-60m.json"), after);
  at(path.join(hourly, "^HSI-60m.json"), before);
  try {
    setYahooLedger({ dir, active: () => true });
    const o = { dailyDir: daily, hourlyDir: hourly, dailySince: since, hourlySince: since, holds: (s: string) => s === "AAPL" };
    assert.deepEqual(seedYahooLedger(o), { daily: 1, hourly: 1 });
    const l = yahooLedger()!;
    assert.deepEqual(Object.keys(l.names).sort(), ["^FTSE", "^N225"]);
    assert.equal(l.names["^FTSE"].seeded, true);
    assert.equal(l.names["^FTSE"].last, new Date(after).toISOString());
    const rows = yahooLeftReport(l, () => false).rows;
    assert.deepEqual(rows.map((r) => [r.ticker, r.uses]).sort(), [["^FTSE", ["daily"]], ["^N225", ["hourly"]]]);
    assert.equal(seedYahooLedger(o), null, "once");
    // A switch that isn't on seeds nothing for its use.
    setYahooLedger({ dir: path.join(root, "other"), active: () => true });
    assert.deepEqual(seedYahooLedger({ ...o, dailySince: null }), { daily: 0, hourly: 1 });
  } finally {
    setYahooLedger(null);
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("kinds and FMP's spellings", () => {
  assert.deepEqual(["^FTSE", "GC=F", "EURGBP=X", "JPY=X", "SOL-USD", "VOD.L"].map(yahooKind), ["index", "future", "fx", "fx", "crypto", "listing"]);
  assert.deepEqual(fmpCandidates("^ftse"), ["^FTSE"]);
  assert.deepEqual(fmpCandidates("GC=F"), ["GCUSD"]);
  assert.deepEqual(fmpCandidates("EURGBP=X"), ["EURGBP", "GBPEUR"]);
  assert.deepEqual(fmpCandidates("JPY=X"), ["USDJPY", "JPYUSD"]);
  assert.deepEqual(fmpCandidates("SOL-USD"), ["SOLUSD"]);
  assert.deepEqual(fmpCandidates("VOD.L"), ["VOD.L"]);
  assert.deepEqual(fmpCandidates("BT-A.L"), ["BT-A.L"]);
  assert.deepEqual(fmpCandidates("BRD.RO"), ["BRD.BU", "BRD.RO"], "the alert database's spelling first");
});

test("asking FMP: each name's first spelling FMP quotes, none, or left unasked when FMP refuses", async () => {
  const dir = scratch();
  try {
    setYahooLedger({ dir, active: () => true });
    for (const t of ["^FTSE", "JPY=X", "ZZZZ.XX", "GC=F"]) noteYahoo("daily", t);
    const asked: string[][] = [];
    const fetchFn = (async (url: string) => {
      const syms = decodeURIComponent(String(url).split("/quote/")[1].split("?")[0]).split(",");
      asked.push(syms);
      if (syms.includes("GCUSD")) return { ok: true, json: async () => ({ "Error Message": "limit" }) } as any;
      const rows = syms.filter((s) => s === "^FTSE" || s === "JPYUSD").map((s) => ({ symbol: s, price: 1, name: `${s} name`, exchange: "INDEX" }));
      return { ok: true, json: async () => rows } as any;
    }) as typeof fetch;
    // All four names' spellings go in one batch, which FMP refuses (GC=F's is in it): none is asked.
    let r = await checkYahooLedgerOnFmp("k", { fetchFn });
    assert.deepEqual(r, { asked: 0, has: 0, none: 0 });
    // Without the refused future: two have it (JPY=X under its second spelling), one none.
    setYahooLedger({ dir: scratch(), active: () => true });
    for (const t of ["^FTSE", "JPY=X", "ZZZZ.XX"]) noteYahoo("daily", t);
    r = await checkYahooLedgerOnFmp("k", { fetchFn });
    assert.deepEqual(r, { asked: 3, has: 2, none: 1 });
    const l = yahooLedger()!;
    assert.equal(l.names["JPY=X"].fmp?.symbol, "JPYUSD");
    assert.equal(l.names["^FTSE"].fmp?.name, "^FTSE name");
    assert.equal(l.names["ZZZZ.XX"].fmp?.symbol, null);
    // Asked again within the week: nothing is due.
    assert.deepEqual(await checkYahooLedgerOnFmp("k", { fetchFn }), { asked: 0, has: 0, none: 0 });
    assert.equal((await checkYahooLedgerOnFmp("k", { fetchFn, all: true })).asked, 3);
    const rep = yahooLeftReport(l, (s) => s === "^FTSE");
    assert.deepEqual([rep.counts.names, rep.counts.heldNow, rep.counts.fmpHas, rep.counts.fmpNone, rep.counts.fmpUnasked], [2, 1, 1, 1, 0]);
    assert.deepEqual(rep.counts.byKind, { fx: 1, listing: 1 });
    // A FactSet code: FMP is asked under the spellings given first (a universe row's alert symbol), then its own.
    noteYahoo("daily", "VOD-GB");
    let seen: string[] = [];
    const quoteVod = (async (url: string) => {
      const syms = decodeURIComponent(String(url).split("/quote/")[1].split("?")[0]).split(",");
      seen = syms;
      return { ok: true, json: async () => syms.filter((s) => s === "VOD.L").map((s) => ({ symbol: s, price: 1 })) } as any;
    }) as typeof fetch;
    assert.deepEqual(await checkYahooLedgerOnFmp("k", { fetchFn: quoteVod, more: (s) => (s === "VOD-GB" ? ["vod.l"] : []) }), { asked: 1, has: 1, none: 0 });
    assert.deepEqual(seen, ["VOD.L", "VOD-GB"]);
    assert.equal(yahooLedger()!.names["VOD-GB"].fmp?.symbol, "VOD.L");
    const gu = { ticker: "VOD", listed: true, fmp: true, alertSymbol: "VOD.L", held: true };
    const rep2 = yahooLeftReport(yahooLedger()!, () => false, (s) => (s === "VOD-GB" ? gu : s === "ZZZZ.XX" ? { ...gu, listed: false, held: false } : null));
    assert.deepEqual(rep2.rows.find((r) => r.ticker === "VOD-GB")!.gu, gu);
    assert.deepEqual(rep2.counts.gu, { none: 2, noPrices: 0, retired: 1, fmpCant: 0, listedNotHeld: 0, heldByRow: 1 });
    // With Yahoo off, a listing the copy has no bars for is out of the lists for that reason, not retired.
    const rep3 = yahooLeftReport(yahooLedger()!, () => false, (s) => (s === "ZZZZ.XX" ? { ...gu, listed: false, prices: false, held: false } : null));
    assert.deepEqual([rep3.counts.gu.noPrices, rep3.counts.gu.retired], [1, 0]);
  } finally {
    setYahooLedger(null);
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("source: every place Yahoo still answers notes it, and every caller that asks Yahoo itself says why", () => {
  const read = (f: string) => fs.readFileSync(path.join(process.cwd(), f), "utf8");
  const yp = read("server/yahooPrices.ts");
  for (const fn of ["export function readCachedPrices", "export async function fetchYahooPrices("]) {
    const body = yp.slice(yp.indexOf(fn), yp.indexOf("\n}\n", yp.indexOf(fn)));
    assert.match(body, /noteDaily\(opts, sym\)/, fn);
  }
  const paced = yp.slice(yp.indexOf("export async function fetchYahooPricesPaced"));
  assert.match(paced.slice(0, paced.indexOf("loadMisses()")), /noteYahoo\("daily", sym\)/);
  assert.match(read("server/intradayPrices.ts"), /noteYahoo\("hourly", sym\)/);
  const routes = read("server/routes.ts");
  assert.match(routes, /noteYahoo\("quote", ask\[i\]\)/);
  assert.match(routes, /noteYahooSearch\(/);
  assert.match(read("server/absDirection/index.ts"), /noteYahoo\("daily", resolved\)/);
  const offenders: string[] = [];
  const walk = (d: string) => {
    for (const e of fs.readdirSync(path.join(process.cwd(), d), { withFileTypes: true })) {
      const p = `${d}/${e.name}`;
      if (e.isDirectory()) { if (e.name !== "gen") walk(p); continue; }
      if (!/\.ts$/.test(e.name)) continue;
      const src = read(p).split("\n").filter((l) => !/^\s*(\/\/|\*|\/\*)/.test(l)).join("\n"); // code, not comments
      for (const m of src.matchAll(/\{[^{}]*\b(?:yahoo: true|full: true)\b[^{}]*\}/g)) if (!/\bwhy: "/.test(m[0])) offenders.push(`${p}: ${m[0]}`);
    }
  };
  walk("server");
  assert.deepEqual(offenders, []);
});
