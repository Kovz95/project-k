// viz's copy of the alert price database (server/bars, docs/one-price-source-plan.md step 4): the file
// format, the digest the store writes, merging, and syncs and checks against a store held in memory.
// npx tsx --tsconfig tsconfig.json --test scripts/bars-mirror.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  BAR_KINDS, KIND_COLUMNS, dayOf, decodeSeries, encodeSeries, isoOf, mergeSeries, seriesDigest, seriesOf, summarize,
  type BarKind, type BarSeries,
} from "../server/bars/format";
import { BarStore, tickerFile, tickerOfFile } from "../server/bars/store";
import { checkBars, syncBars, type BarSource, type SourceBlock } from "../server/bars/sync";

const tmpDir = () => fs.mkdtempSync(path.join(os.tmpdir(), "bars-mirror-"));

function eq(a: BarSeries | null, b: BarSeries | null, msg?: string) {
  const plain = (s: BarSeries | null) => s && s.days.length ? { kind: s.kind, days: [...s.days], cols: s.cols.map((c) => [...c].map((v) => (Object.is(v, -0) ? "-0" : Number.isNaN(v) ? "NaN" : v))) } : null;
  assert.deepEqual(plain(a), plain(b), msg);
}

test("a file holds the rows bit for bit: NaN, -0, big volumes, any number of rows", () => {
  for (const n of [0, 1, 3, 4, 5]) {
    const days = Array.from({ length: n }, (_, i) => 12000 + i);
    const s = seriesOf("daily", days, KIND_COLUMNS.daily.map((_, j) => days.map((d, i) => (i === 1 && j === 0 ? NaN : i === 2 && j === 3 ? -0 : d * 1.25 + j + 2 ** 52 * (j === 4 ? 1 : 0)))));
    const back = decodeSeries(encodeSeries(s, 7));
    assert.equal(back.historyVersion, 7);
    eq(back, s, `${n} rows`);
  }
  // A buffer that isn't 8-aligned is read too.
  const s = seriesOf("dividends", [19000, 19091], [[0.25, 0.26], [NaN, 0.52]]);
  const enc = encodeSeries(s, 0);
  const offset = Buffer.alloc(enc.length + 3);
  enc.copy(offset, 3);
  eq(decodeSeries(offset.subarray(3)), s);
  assert.throws(() => decodeSeries(Buffer.from("nope, not a bars file at all")));
  assert.throws(() => decodeSeries(enc.subarray(0, enc.length - 8)));
  assert.throws(() => seriesOf("daily", [1, 2], [[1, 2]]));
});

test("the digest is the store's: every case of the Go fixture", () => {
  const fx = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, "../../stockalert/apps/grpc/price_service/testdata/bar_digest.json"), "utf8"));
  assert.ok(fx.cases.length >= 4);
  for (const c of fx.cases) {
    const cols = ((c.cols ?? []) as (number | null)[][]).map((col) => col.map((v) => (v === null ? NaN : v)));
    const kind: BarKind = cols.length === 2 ? "dividends" : "daily";
    const s = cols.length ? seriesOf(kind, c.days ?? [], cols) : seriesOf("daily", [], KIND_COLUMNS.daily.map(() => []));
    assert.equal(seriesDigest(s), c.sha256, c.name);
  }
  // Any NaN is one NaN; a zero's sign counts.
  const nan2 = new Float64Array(new BigUint64Array([0x7ff8000000000123n]).buffer)[0];
  const a = seriesOf("dividends", [5], [[1], [NaN]]), b = seriesOf("dividends", [5], [[1], [nan2]]);
  assert.equal(seriesDigest(a), seriesDigest(b));
  assert.notEqual(seriesDigest(seriesOf("dividends", [5], [[0], [1]])), seriesDigest(seriesOf("dividends", [5], [[-0], [1]])));
});

test("merging puts changed days in place and new days in order", () => {
  const base = seriesOf("dividends", [10, 20, 30], [[1, 2, 3], [1, 2, 3]]);
  const m = mergeSeries(base, seriesOf("dividends", [5, 20, 40], [[0.5, 22, 4], [0.5, 22, 4]]));
  assert.deepEqual([...m.days], [5, 10, 20, 30, 40]);
  assert.deepEqual([...m.cols[0]], [0.5, 1, 22, 3, 4]);
  assert.equal(mergeSeries(base, seriesOf("dividends", [], [[], []])), base);
  assert.throws(() => mergeSeries(base, seriesOf("daily", [], KIND_COLUMNS.daily.map(() => []))));
});

test("ticker file names: safe on any disk, and read back", () => {
  for (const t of ["AAPL", "BT-A.L", "X-A.SN", "REI-UN.TO", "0700.HK", "^VIX", "EUR/USD", "brk.b", "A%B", "ÅB.ST"]) {
    const f = tickerFile(t);
    assert.match(f, /^[A-Z0-9._%-]+\.bin$/, t);
    assert.equal(tickerOfFile(f), t);
  }
  assert.notEqual(tickerFile("abc"), tickerFile("ABC"));
  assert.equal(isoOf(dayOf("2003-01-02")), "2003-01-02");
});

// ── A store in memory, with the database's rules ─────────────────────────────────────────────────────────

type Row = { day: number; vals: number[]; at: number };

class MemStore implements BarSource {
  clock = 1_000_000;
  rows = new Map<string, Map<BarKind, Map<number, Row>>>();
  changes = new Map<string, { at: number; version: number }>();
  calls = { tickers: 0, stream: 0, digests: 0, rowsSent: 0 };
  /** Writes that commit `lag` ms after they are stamped (a transaction's start). */
  write(ticker: string, kind: BarKind, day: number, vals: number[], lag = 0) {
    const at = this.clock - lag;
    const t = this.rows.get(ticker) ?? new Map();
    const k = t.get(kind) ?? new Map();
    k.set(day, { day, vals, at });
    t.set(kind, k);
    this.rows.set(ticker, t);
    const c = this.changes.get(ticker) ?? { at, version: 0 };
    this.changes.set(ticker, { at: Math.max(c.at, at), version: c.version });
  }
  remove(ticker: string, kind: BarKind, day?: number) {
    const k = this.rows.get(ticker)?.get(kind);
    if (!k) return;
    if (day === undefined) k.clear(); else k.delete(day);
    const c = this.changes.get(ticker) ?? { at: this.clock, version: 0 };
    this.changes.set(ticker, { at: this.clock, version: c.version + 1 });
  }
  /** A migration's rename: rows move, no delete is noted for the old ticker. */
  rename(from: string, to: string) {
    const t = this.rows.get(from)!;
    this.rows.delete(from);
    for (const k of t.values()) for (const r of k.values()) r.at = this.clock;
    this.rows.set(to, t);
    this.changes.set(to, { at: this.clock, version: 0 });
  }
  series(ticker: string, kind: BarKind, since?: number): BarSeries | null {
    const k = [...(this.rows.get(ticker)?.get(kind)?.values() ?? [])].filter((r) => since === undefined || r.at >= since).sort((a, b) => a.day - b.day);
    if (!k.length) return null;
    return seriesOf(kind, k.map((r) => r.day), KIND_COLUMNS[kind].map((_, j) => k.map((r) => r.vals[j])));
  }
  async tickers(since?: Date) {
    this.calls.tickers++;
    const asOf = new Date(this.clock);
    if (since) return { asOf, tickers: [...this.changes].filter(([, c]) => c.at >= since.getTime()).map(([ticker, c]) => ({ ticker, version: c.version })).sort((a, b) => a.ticker.localeCompare(b.ticker)) };
    const held = [...this.rows].filter(([, t]) => [...t.values()].some((k) => k.size)).map(([t]) => t).sort();
    return { asOf, tickers: held.map((ticker) => ({ ticker, version: this.changes.get(ticker)?.version ?? 0 })) };
  }
  async stream(tickers: string[], updatedSince: Date | undefined, onBlock: (b: SourceBlock) => void) {
    this.calls.stream++;
    for (const kind of BAR_KINDS) for (const ticker of tickers) {
      const s = this.series(ticker, kind, updatedSince?.getTime());
      if (!s) continue;
      this.calls.rowsSent += s.days.length;
      onBlock({ ticker, kind, version: this.changes.get(ticker)?.version ?? 0, days: [...s.days], cols: s.cols.map((c) => [...c]) });
    }
  }
  async digests(tickers: string[]) {
    this.calls.digests++;
    return tickers.flatMap((ticker) => BAR_KINDS.map((kind) => ({ ticker, kind, version: this.changes.get(ticker)?.version ?? 0, ...summarize(this.series(ticker, kind)) })));
  }
}

const bar = (d: number) => [d + 0.5, d + 1, d - 1, d, d * 100];

function seed(src: MemStore, tickers: string[], days = 30) {
  for (const t of tickers) {
    for (let d = 0; d < days; d++) src.write(t, "daily", 12000 + d, bar(d));
    for (let w = 0; w < days / 5; w++) src.write(t, "weekly", 12004 + 7 * w, bar(w));
    src.write(t, "monthly", 12029, bar(1));
  }
  src.write(tickers[0], "dividends", 12010, [0.25, NaN]);
}

/** Every ticker of the store, every kind, equal on both sides. */
function assertSame(store: BarStore, src: MemStore) {
  const tickers = new Set([...src.rows.keys(), ...Object.keys(store.read().tickers), ...store.filedTickers()]);
  for (const t of tickers) for (const k of BAR_KINDS) eq(store.series(t, k), src.series(t, k), `${t} ${k}`);
}

test("a first sync copies everything; later syncs read only what changed", async () => {
  const dir = tmpDir();
  const src = new MemStore();
  seed(src, ["AAA", "BBB", "CCC"]);
  const store = new BarStore(dir);
  const r1 = await syncBars(store, src, { batch: 2, pauseMs: 0 });
  assert.equal(r1.kind, "first");
  assert.equal(r1.whole, 3);
  assertSame(store, src);
  assert.equal(store.totals().daily, 90);

  // The next sync reads again what was written within the margin before its cursor (here, everything:
  // the seed is stamped at the first sync's clock). After that, nothing changed: one call, nothing read.
  src.clock += 20 * 60_000;
  const r2 = await syncBars(store, src, { pauseMs: 0 });
  assert.equal(r2.changed, 3);
  assert.equal(r2.whole, 0);
  src.clock += 20 * 60_000;
  const sent = src.calls.rowsSent;
  const r2b = await syncBars(store, src, { pauseMs: 0 });
  assert.equal(r2b.whole + r2b.changed + r2b.listed, 0);
  assert.equal(src.calls.rowsSent, sent);

  // A new bar, an old bar rewritten (a split adjusts every past price without deleting a day), a dividend.
  src.clock += 15 * 60_000 + 60_000;
  src.write("AAA", "daily", 12030, bar(30));
  src.write("BBB", "daily", 12003, [1, 2, 0.5, 1.5, 7]);
  src.write("CCC", "dividends", 12020, [0.1, 0.2]);
  const before = src.calls.rowsSent;
  const r3 = await syncBars(store, src, { pauseMs: 0 });
  assert.equal(r3.changed, 3);
  assert.equal(r3.whole, 0);
  assert.ok(src.calls.rowsSent - before < 10, `read ${src.calls.rowsSent - before} rows`);
  assertSame(store, src);

  // The copy survives a restart: a new BarStore on the same folder.
  assertSame(new BarStore(dir), src);
});

test("a delete moves the version and the ticker is read whole; a ticker gone is removed", async () => {
  const src = new MemStore();
  seed(src, ["AAA", "BBB", "CCC"]);
  const store = new BarStore(tmpDir());
  await syncBars(store, src, { pauseMs: 0 });
  src.clock += 20 * 60_000;
  src.remove("AAA", "daily", 12005);
  for (const k of BAR_KINDS) src.remove("CCC", k);
  const r = await syncBars(store, src, { pauseMs: 0 });
  assert.equal(r.whole, 2);
  assert.equal(r.removed, 1);
  assert.equal(store.series("AAA", "daily")!.days.length, 29);
  assert.equal(store.read().tickers.CCC, undefined);
  assert.equal(store.filedTickers().has("CCC"), false);
  assertSame(store, src);
});

test("a write that commits late is still read: the margin", async () => {
  const src = new MemStore();
  seed(src, ["AAA"]);
  const store = new BarStore(tmpDir());
  await syncBars(store, src, { pauseMs: 0 });
  // Stamped 5 minutes before the cursor, committed after the sync that set it.
  src.clock += 60_000;
  await syncBars(store, src, { pauseMs: 0 });
  src.write("AAA", "daily", 12001, [9, 9, 9, 9, 9], 5 * 60_000);
  src.clock += 60_000;
  await syncBars(store, src, { pauseMs: 0, marginMs: 15 * 60_000 });
  assertSame(store, src);
  // With no margin it would be missed: the check finds it and reads the ticker again.
  const store2 = new BarStore(tmpDir());
  const src2 = new MemStore();
  seed(src2, ["AAA"]);
  await syncBars(store2, src2, { pauseMs: 0 });
  src2.clock += 60_000;
  await syncBars(store2, src2, { pauseMs: 0, marginMs: 0 });
  src2.write("AAA", "daily", 12001, [9, 9, 9, 9, 9], 5 * 60_000);
  src2.clock += 60_000;
  await syncBars(store2, src2, { pauseMs: 0, marginMs: 0 });
  assert.notEqual(store2.series("AAA", "daily")!.cols[3][1], 9);
  const c = await checkBars(store2, src2, { pauseMs: 0 });
  assert.equal(c.valuesDiffer, 1);
  assert.equal(c.repaired, 1);
  assert.equal(c.stillDiffer, 0);
  assertSame(store2, src2);
});

test("a first sync that fails part way goes on from where it was, and only then sets its cursor", async () => {
  const src = new MemStore();
  seed(src, ["AAA", "BBB", "CCC", "DDD"]);
  const store = new BarStore(tmpDir());
  const real = src.stream.bind(src);
  let calls = 0;
  src.stream = async (...a) => { if (++calls === 2) throw new Error("Envoy went away"); return real(...a); };
  await assert.rejects(syncBars(store, src, { batch: 2, pauseMs: 0 }), /Envoy/);
  assert.equal(store.read().cursor, null);
  assert.deepEqual(Object.keys(store.read().tickers).sort(), ["AAA", "BBB"]);
  // Meanwhile one of the tickers already read changes.
  src.clock += 30 * 60_000;
  src.write("AAA", "daily", 12030, bar(30));
  src.stream = real;
  const r = await syncBars(new BarStore(store.dir), src, { batch: 2, pauseMs: 0 });
  assert.equal(r.kind, "first");
  assert.equal(r.whole, 2, "only the two it hadn't read");
  assert.equal(r.changed, 2);
  const again = new BarStore(store.dir);
  assert.ok(again.read().cursor);
  assert.equal(again.read().started, null);
  assertSame(again, src);
});

test("the check finds a damaged file, rows the copy lacks, and a renamed ticker, and repairs them", async () => {
  const dir = tmpDir();
  const src = new MemStore();
  seed(src, ["AAA", "BBB", "CCC"]);
  const store = new BarStore(dir);
  await syncBars(store, src, { pauseMs: 0 });
  const clean = await checkBars(store, src, { pauseMs: 0 });
  assert.equal(clean.compared, clean.matched);
  assert.equal(clean.compared, 3 * 3 + 1);

  // One value changed on disk, one file gone, and a migration renames CCC to CCC2 without a delete.
  const s = store.series("AAA", "weekly")!;
  const damaged = seriesOf("weekly", [...s.days], s.cols.map((c, j) => [...c].map((v, i) => (i === 2 && j === 3 ? v + 0.01 : v))));
  fs.writeFileSync(path.join(dir, "weekly", tickerFile("AAA")), encodeSeries(damaged, 0));
  fs.rmSync(path.join(dir, "monthly", tickerFile("BBB")));
  src.clock += 60_000;
  src.rename("CCC", "CCC2");

  const counted = await checkBars(store, src, { pauseMs: 0, repair: false });
  assert.equal(counted.valuesDiffer, 1);
  assert.ok(counted.missingHere >= 3 + 1); // CCC2's three kinds and BBB's monthly
  assert.ok(counted.extraHere >= 3);       // CCC's three kinds
  assert.equal(counted.repaired, 0);

  const fixed = await checkBars(store, src, { pauseMs: 0 });
  assert.equal(fixed.stillDiffer, 0);
  assert.deepEqual(fixed.sample, ["AAA", "BBB", "CCC", "CCC2"]);
  assertSame(store, src);
  assert.equal(store.read().tickers.CCC, undefined);
  const again = await checkBars(store, src, { pauseMs: 0 });
  assert.equal(again.compared, again.matched);
});

test("a first sync drops a copy's tickers the store doesn't hold", async () => {
  const dir = tmpDir();
  const src = new MemStore();
  seed(src, ["AAA"]);
  const store = new BarStore(dir);
  store.put("OLD", 3, { daily: seriesOf("daily", [1], KIND_COLUMNS.daily.map(() => [1])) }, true);
  store.saveManifest();
  const r = await syncBars(new BarStore(dir), src, { pauseMs: 0 });
  assert.equal(r.removed, 1);
  assertSame(new BarStore(dir), src);
});

test("syncs and checks never overlap", async () => {
  const src = new MemStore();
  seed(src, ["AAA", "BBB"]);
  const store = new BarStore(tmpDir());
  let inFlight = 0, most = 0;
  const real = src.stream.bind(src);
  src.stream = async (...a) => { most = Math.max(most, ++inFlight); await new Promise((r) => setTimeout(r, 5)); try { return await real(...a); } finally { inFlight--; } };
  await Promise.all([syncBars(store, src, { pauseMs: 0, batch: 1 }), checkBars(store, src, { pauseMs: 0, batch: 1 }), syncBars(store, src, { pauseMs: 0, batch: 1 })]);
  assert.equal(most, 1);
  assertSame(store, src);
});
