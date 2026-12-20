// Step 8 part 2 (docs/one-price-source-plan.md): a name the copy misses is asked of the store, which keeps it when FMP
// has it (server/bars/keep.ts, PriceService.KeepDailyBars); the copy then answers it.
// npx tsx --tsconfig tsconfig.json --test scripts/bars-keep.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { dayOf, seriesOf } from "../server/bars/format";
import { BarStore } from "../server/bars/store";
import { resolveHeld, storeAnswer } from "../server/bars/hub";
import { Keeper, REMEMBER_MS, fmpCandidates, keepSpellings, setKeeper, type KeepAnswer, type KeepAsk } from "../server/bars/keep";
import { fetchYahooPrices, readCachedPrices, setStoreKeeper, setStorePriceSource } from "../server/yahooPrices";

const tmp = (p: string) => fs.mkdtempSync(path.join(os.tmpdir(), p));

function putDaily(s: BarStore, t: string, days: string[], closes: number[]): void {
  const c = closes;
  s.put(t, 1, { daily: seriesOf("daily", days.map(dayOf), [c, c, c, c, c.map(() => 100)]) }, true);
  s.saveManifest();
}

interface Harness { keeper: Keeper; calls: Array<{ asks: KeepAsk[]; wait: number }>; syncs: number; now: { t: number } }

function harness(store: BarStore, answer: (a: KeepAsk) => Omit<KeepAnswer, "name">, opts: { file?: string; onSync?: () => void; active?: () => boolean } = {}): Harness {
  const h = { calls: [] as Harness["calls"], syncs: 0, now: { t: Date.parse("2026-12-20T12:00:00Z") } } as Harness;
  h.keeper = new Keeper({
    file: opts.file ?? path.join(tmp("keep-"), "kept.json"),
    call: async (asks, wait) => {
      h.calls.push({ asks, wait });
      return asks.map((a) => ({ name: a.name, ...answer(a) }));
    },
    sync: async () => { h.syncs++; opts.onSync?.(); },
    holds: (symbol) => !!store.read().tickers[symbol],
    active: opts.active ?? (() => true),
    now: () => h.now.t,
  });
  return h;
}

test("asks from one moment go in one call; each outcome is remembered, the lasting ones across a restart", async () => {
  const s = new BarStore(tmp("keep-store-"));
  putDaily(s, "VOD.L", ["2024-01-02"], [70]);
  const file = path.join(tmp("keep-file-"), "kept.json");
  const answers: Record<string, Omit<KeepAnswer, "name">> = {
    "GC=F": { status: "held", symbol: "GCUSD" },
    "HEDEF-TR": { status: "none", symbol: "HEDEF.IS", reason: "listed; FMP has no bars for it" },
    SPYG: { status: "pending", symbol: "SPYG", exchange: "NYSE" },
    "^SOMEINDEX": { status: "unasked", reason: "FMP's quote didn't answer" },
  };
  const h = harness(s, (a) => answers[a.name], { file, onSync: () => putDaily(s, "GCUSD", ["2024-01-02"], [2000]) });
  const got = await Promise.all([
    h.keeper.keep("gc=f", ["GCUSD"], true),
    h.keeper.keep("HEDEF-TR", ["HEDEF.IS"], false),
    h.keeper.keep("SPYG", ["SPYG"], true),
    h.keeper.keep("^SOMEINDEX", ["^SOMEINDEX"], false),
    h.keeper.keep("GC=F", ["GCUSD"], true), // the same name again while it is asked: one ask
  ]);
  assert.deepEqual(got, [true, false, false, false, true]);
  assert.equal(h.calls.length, 1);
  assert.deepEqual(h.calls[0].asks.map((a) => a.name), ["GC=F", "HEDEF-TR", "SPYG", "^SOMEINDEX"]);
  assert.equal(h.calls[0].wait, 30, "a waiting reader in the batch makes the call wait");
  assert.equal(h.syncs, 1, "the held name synced the copy");
  assert.equal(h.keeper.symbolOf("GC=F"), "GCUSD");

  // Asked again: the held name is answered, the none one isn't asked about for a day, the pending one after 2 minutes,
  // the unasked one after 10.
  assert.equal(await h.keeper.keep("GC=F", ["GCUSD"], true), true);
  assert.equal(await h.keeper.keep("HEDEF-TR", ["HEDEF.IS"], true), false);
  assert.equal(h.calls.length, 1);
  h.now.t += REMEMBER_MS.pending;
  await h.keeper.keep("SPYG", ["SPYG"], true);
  assert.equal(h.calls.length, 2);
  assert.deepEqual(h.keeper.stats().remembered, { held: 1, kept: 0, pending: 1, none: 1, unasked: 1 });

  // Across a restart: the held spelling and the none answer, not the short-lived ones.
  h.keeper.save();
  const again = harness(s, (a) => answers[a.name], { file });
  assert.equal(again.keeper.symbolOf("GC=F"), "GCUSD");
  assert.equal(await again.keeper.keep("HEDEF-TR", ["HEDEF.IS"], true), false);
  assert.equal(await again.keeper.keep("SPYG", ["SPYG"], false), false);
  assert.equal(again.calls.length, 1, "only the pending name is asked about again");
  assert.deepEqual(again.calls[0].asks.map((a) => a.name), ["SPYG"]);
  assert.equal(again.calls[0].wait, 0);
});

test("nothing is asked while the copy doesn't answer, nor for a name without spellings; a failed call is forgotten", async () => {
  const s = new BarStore(tmp("keep-store-"));
  let on = false;
  let fail = true;
  const h = harness(s, () => ({ status: "none" }), { active: () => on });
  assert.equal(await h.keeper.keep("SPYG", ["SPYG"], true), false);
  assert.equal(h.calls.length, 0);
  on = true;
  assert.equal(await h.keeper.keep("NOSPELL", [], true), false);
  assert.equal(h.calls.length, 0);
  const failing = new Keeper({
    file: path.join(tmp("keep-"), "kept.json"),
    call: async () => { if (fail) throw new Error("UNAVAILABLE"); return [{ name: "SPYG", status: "pending", symbol: "SPYG" }]; },
    sync: async () => undefined, holds: () => false, active: () => true,
  });
  assert.equal(await failing.keep("SPYG", ["SPYG"], true), false);
  assert.equal(failing.stats().failedCalls, 1);
  assert.equal(failing.remembered("SPYG"), null);
  fail = false;
  await failing.keep("SPYG", ["SPYG"], true);
  assert.equal(failing.remembered("SPYG")?.status, "pending");
});

test("a kept name the copy lacks is synced, not asked about again, at most once a minute", async () => {
  const s = new BarStore(tmp("keep-store-"));
  const h = harness(s, () => ({ status: "kept", symbol: "QQQM" }));
  assert.equal(await h.keeper.keep("QQQM", ["QQQM"], true), false, "the sync didn't bring it");
  assert.equal(h.syncs, 1);
  assert.equal(await h.keeper.keep("QQQM", ["QQQM"], true), false);
  assert.equal(h.syncs, 1, "not again within the minute");
  h.now.t += 60_000;
  putDaily(s, "QQQM", ["2024-01-02"], [200]);
  assert.equal(await h.keeper.keep("QQQM", ["QQQM"], true), true);
  assert.equal(h.calls.length, 1);
});

test("spellings: the universe's first, an FX rate only as written, nothing with '='", () => {
  assert.deepEqual(keepSpellings(["GCUSD"], ["GC=F"], false), ["GCUSD"]);
  assert.deepEqual(keepSpellings(["EURGBP", "GBPEUR"], ["EURGBP=X"], true), ["EURGBP"]);
  assert.deepEqual(keepSpellings(["VOD.L", "vod.l"], ["VOD.L", "VOD-GB"], false), ["VOD.L", "VOD-GB"]);
  assert.equal(keepSpellings(Array.from({ length: 12 }, (_, i) => `S${i}`), [], false).length, 8);
});

test("FMP's spellings of Charts' names", () => {
  assert.deepEqual(fmpCandidates("^ftse"), ["^FTSE"]);
  assert.deepEqual(fmpCandidates("GC=F"), ["GCUSD"]);
  assert.deepEqual(fmpCandidates("EURGBP=X"), ["EURGBP", "GBPEUR"]);
  assert.deepEqual(fmpCandidates("JPY=X"), ["USDJPY", "JPYUSD"]);
  assert.deepEqual(fmpCandidates("SOL-USD"), ["SOLUSD"]);
  assert.deepEqual(fmpCandidates("VOD.L"), ["VOD.L"]);
  assert.deepEqual(fmpCandidates("BT-A.L"), ["BT-A.L"]);
  assert.deepEqual(fmpCandidates("BRD.RO"), ["BRD.BU", "BRD.RO"], "the alert database's spelling first");
});

test("the hub finds a kept spelling, and the readers answer from the copy after the keep", async () => {
  const s = new BarStore(tmp("keep-store-"));
  putDaily(s, "VOD.L", ["2024-01-02"], [70]);
  s.read().cursor = "2026-12-20T00:00:00Z";
  const h = harness(s, () => ({ status: "kept", symbol: "GCUSD", exchange: "ANYDAY" }), {
    onSync: () => { putDaily(s, "GCUSD", ["2024-01-02", "2024-01-03"], [2000, 2010]); s.read().cursor = "2026-12-20T00:00:00Z"; },
  });
  setKeeper(h.keeper);
  setStorePriceSource((ticker, sym) => storeAnswer(s, ticker, sym));
  const waits: boolean[] = [];
  setStoreKeeper((ticker, sym, wait) => { waits.push(wait); return h.keeper.keep(sym || ticker, ["GCUSD"], wait); });
  try {
    assert.equal(resolveHeld(s, "GC=F", "GC=F"), null);
    // The cached reader starts the ask and doesn't wait (null).
    assert.equal(readCachedPrices("GC=F"), null);
    assert.deepEqual(waits, [false]);
    // The async reader waits, and gets the copy's bars.
    const p = await fetchYahooPrices("GC=F");
    assert.equal(p.source, "store");
    assert.deepEqual(p.closes, [2000, 2010]);
    assert.deepEqual(resolveHeld(s, "GC=F", "GC=F"), { symbol: "GCUSD", invert: false });
    assert.equal(h.calls.length, 1, "the two reads asked once");
    assert.equal(h.calls[0].wait, 30, "the waiting reader made the queued ask wait");
  } finally {
    setStoreKeeper(null);
    setStorePriceSource(null);
    setKeeper(null);
  }
});
