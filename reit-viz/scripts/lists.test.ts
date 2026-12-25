// Saved lists (docs/valuation-alerts-and-lists-plan.md, L1): a basket plus pairs, Discord on/off and kind, in the
// one file /api/baskets has always served; a basket saved there keeps the list's own fields; each member's alert
// symbol by the one rule.
// Run: npx tsx --tsconfig tsconfig.json --test scripts/lists.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "fs";
import os from "os";
import path from "path";
import express from "express";
import { asList, keepListFields, listFieldsOf, normalizePair } from "../shared/lists";
import { deleteList, readStored, registerListRoutes, saveBasket, saveList, symbolsOf } from "../server/lists";

const isMode = (m: unknown) => m === "bloomberg" || m === "factset";
const tmpFile = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), "lists-")), "baskets.json");
const basket = (over: Record<string, unknown> = {}) => ({
  id: "b1", name: "Net lease", tickers: ["O", "NNN", "ADC"], createdAt: 1, updatedAt: 2,
  weighting: "equal", rebalance: "monthly", customWeights: {}, volLookback: 60, ...over,
});

test("a list's own fields: pairs in their order without repeats, Discord off unless on, kind list unless book", () => {
  assert.deepEqual(listFieldsOf({}), { pairs: [], alerts: { enabled: false }, kind: "list" });
  assert.deepEqual(
    listFieldsOf({ pairs: [{ a: "o", b: "nnn" }, { a: "O", b: "NNN" }, { a: "NNN", b: "O" }, { a: "X", b: "X" }, { a: "Y" }], alerts: { enabled: true }, kind: "book" }),
    { pairs: [{ a: "O", b: "NNN" }, { a: "NNN", b: "O" }], alerts: { enabled: true }, kind: "book" },
  );
  assert.equal(normalizePair({ a: " ", b: "O" }), null);
  assert.deepEqual(listFieldsOf({ alerts: { enabled: "yes" }, kind: "other" }), { pairs: [], alerts: { enabled: false }, kind: "list" });
});

test("a stored basket reads as a list with every basket field kept", () => {
  const l = asList(basket({ dataMode: "factset", extra: 7 }))!;
  assert.equal(l.weighting, "equal");
  assert.equal(l.dataMode, "factset");
  assert.equal(l.extra, 7);
  assert.deepEqual(l.pairs, []);
  assert.equal(asList({ id: "x", name: "no tickers" }), null);
  assert.equal(asList({ id: "", name: "n", tickers: [] }), null);
});

test("a basket saved from the Baskets page keeps the list's pairs and Discord switch; one that carries them replaces them", () => {
  const stored = { ...basket(), pairs: [{ a: "O", b: "NNN" }], alerts: { enabled: true }, kind: "list" };
  const kept = keepListFields(stored, basket({ tickers: ["O", "NNN"] }));
  assert.deepEqual(kept.pairs, [{ a: "O", b: "NNN" }]);
  assert.deepEqual(kept.alerts, { enabled: true });
  assert.deepEqual(kept.tickers, ["O", "NNN"]);
  assert.deepEqual(keepListFields(stored, { ...basket(), pairs: [] }).pairs, []);
  assert.deepEqual(keepListFields(undefined, basket()), basket());
});

test("the file: /api/baskets' save as before (data mode rules), lists' save checked, delete", () => {
  const f = tmpFile();
  assert.deepEqual(readStored(f), []);
  // A new basket takes the active mode; an edit keeps the stored one; one from before modes is Bloomberg.
  assert.equal(saveBasket(f, basket(), "factset", isMode).dataMode, "factset");
  assert.equal(saveBasket(f, basket({ name: "Renamed" }), "bloomberg", isMode).dataMode, "factset");
  fs.writeFileSync(f, JSON.stringify([basket({ id: "old" })]));
  assert.equal(saveBasket(f, basket({ id: "old", name: "x" }), "factset", isMode).dataMode, "bloomberg");
  // What a basket reader gets back is exactly what was saved (no list fields added).
  fs.writeFileSync(f, "[]");
  saveBasket(f, basket(), "factset", isMode);
  assert.deepEqual(readStored(f), [{ ...basket(), dataMode: "factset" }]);
  // A list's save cleans its own fields; a later basket save keeps them.
  const l = saveList(f, { ...basket(), pairs: [{ a: "o", b: "nnn" }, { a: "o", b: "o" }], alerts: { enabled: true } }, "factset", isMode);
  assert.deepEqual(l.pairs, [{ a: "O", b: "NNN" }]);
  saveBasket(f, basket({ tickers: ["O"] }), "factset", isMode);
  const after = asList(readStored(f)[0])!;
  assert.deepEqual([after.tickers, after.pairs, after.alerts], [["O"], [{ a: "O", b: "NNN" }], { enabled: true }]);
  // A list save without pairs keeps the stored ones too.
  assert.deepEqual(saveList(f, basket({ name: "Again" }), "factset", isMode).pairs, [{ a: "O", b: "NNN" }]);
  assert.equal(deleteList(f, "b1"), true);
  assert.equal(deleteList(f, "b1"), false);
  assert.deepEqual(readStored(f), []);
  assert.ok(!fs.existsSync(`${f}.tmp`));
});

test("each member's and pair leg's alert symbol by the one rule; a name without a listing says what was tried", () => {
  const known = new Map([["O", "O"], ["NNN", "NNN"], ["BBOX", "BBOX.L"]]);
  const symbolFor = (t: string) => (known.has(t) ? { symbol: known.get(t)!, tried: known.get(t)! } : { symbol: null, tried: `${t}.X` });
  const s = symbolsOf(asList({ ...basket({ tickers: ["O", "nnn", "BBOX", "GONE", "O"] }), pairs: [{ a: "O", b: "LOST" }] })!, symbolFor);
  assert.deepEqual(s.members, [
    { ticker: "O", symbol: "O" }, { ticker: "NNN", symbol: "NNN" }, { ticker: "BBOX", symbol: "BBOX.L" },
    { ticker: "GONE", symbol: null, tried: "GONE.X" },
  ]);
  assert.deepEqual(s.pairs, [{ a: { ticker: "O", symbol: "O" }, b: { ticker: "LOST", symbol: null, tried: "LOST.X" } }]);
  assert.deepEqual([s.inAlertApp, s.of], [3, 5]);
});

test("the routes: /api/baskets as before, /api/lists with symbols, and when the alert app doesn't answer", async () => {
  const f = tmpFile();
  let up = true;
  const app = express();
  app.use(express.json());
  registerListRoutes(app, {
    file: () => f, activeMode: () => "factset", isMode,
    knownSymbols: async () => { if (!up) throw new Error("unavailable"); return new Set(["O"]); },
    symbolFor: (t, known) => (known.has(t) ? { symbol: t, tried: t } : { symbol: null, tried: t }),
  });
  const server = app.listen(0);
  const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  const post = (p: string, body: unknown) => fetch(`${base}${p}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  try {
    assert.equal((await post("/api/baskets", { name: "no id" })).status, 400);
    const saved = await (await post("/api/baskets", basket())).json();
    assert.deepEqual(saved.basket, { ...basket(), dataMode: "factset" });
    assert.deepEqual(await (await fetch(`${base}/api/baskets`)).json(), { baskets: [{ ...basket(), dataMode: "factset" }] });
    assert.equal((await post("/api/lists", { ...basket(), pairs: "O/NNN" })).status, 400);
    assert.equal((await post("/api/lists", { ...basket(), pairs: [{ a: "O", b: "NNN" }] })).status, 200);
    const got = await (await fetch(`${base}/api/lists`)).json();
    assert.equal(got.symbolsError, null);
    assert.deepEqual([got.lists[0].symbols.inAlertApp, got.lists[0].symbols.of], [1, 3]);
    assert.deepEqual(got.lists[0].pairs, [{ a: "O", b: "NNN" }]);
    up = false;
    const down = await (await fetch(`${base}/api/lists`)).json();
    assert.equal(down.lists[0].symbols, null);
    assert.match(down.symbolsError, /didn't answer/);
    assert.deepEqual((await (await fetch(`${base}/api/lists?symbols=0`)).json()).lists.length, 1);
    assert.deepEqual(await (await post("/api/lists/b1/delete", {})).json(), { deleted: true });
    assert.deepEqual(await (await fetch(`${base}/api/baskets`)).json(), { baskets: [] });
  } finally {
    server.close();
  }
});
