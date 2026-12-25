// The alert app's copy of viz's lists (docs/valuation-alerts-and-lists-plan.md, L2): every saved list and the Book's
// three as alert symbols (a member without a listing left out and counted), a digest per list, only the lists that
// differ sent (the rest named as kept, so a complete write deletes only what viz no longer has), a failed write tried
// again and logged once, the webhook route answering only whether one is set, and the status in counts only.
// Run: npx tsx --tsconfig tsconfig.json --test scripts/lists-copy.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "fs";
import os from "os";
import path from "path";
import express from "express";
import { ClientError, Status } from "nice-grpc-common";
import { asList, type SavedList } from "../shared/lists";
import { registerListRoutes } from "../server/lists";
import {
  BOOK_PREF_KEY, ListsCopy, bookLists, buildCopy, listDigest, planCopy, readListsStrict, registerListCopyRoutes,
  type CopiedList, type DigestRow, type ListsClient,
} from "../server/lists/copy";

const list = (over: Record<string, unknown> = {}): SavedList =>
  asList({ id: "b1", name: "Net lease", tickers: ["O", "NNN", "ADC"], weighting: "equal", ...over })!;
// The one rule, stood in for: three names have a listing (BBOX under another spelling), the rest none.
const SYMBOLS: Record<string, string> = { O: "O", NNN: "NNN", ADC: "ADC", BBOX: "BBOX.L", EPRT: "EPRT", VICI: "VICI" };
const symbolFor = (t: string) => SYMBOLS[t] ?? null;
const BOOK = { v: 1, longs: [{ t: "o", w: 5 }, { t: "VICI" }, { t: "GONE" }], shorts: [{ t: "EPRT" }, { t: "O" }] };

test("the copy: saved lists and the Book's three, as alert symbols; a member or leg without a listing left out and counted", () => {
  const saved = [
    list({ tickers: ["O", "nnn", "BBOX", "GONE", "O"], pairs: [{ a: "O", b: "NNN" }, { a: "NNN", b: "O" }, { a: "O", b: "LOST" }], alerts: { enabled: true } }),
    list({ id: "b2", name: "  Empty  ", tickers: [] }),
  ];
  const c = buildCopy(saved, BOOK, symbolFor);
  assert.deepEqual(c.lists.map((l) => [l.id, l.name, l.kind, l.enabled]), [
    ["b1", "Net lease", "list", true],
    ["b2", "Empty", "list", false],
    ["book:all", "Book", "book", false],
    ["book:long", "Book: longs", "book", false],
    ["book:short", "Book: shorts", "book", false],
  ]);
  const [b1, , all, long, short] = c.lists;
  assert.deepEqual(b1.tickers, ["O", "NNN", "BBOX.L"]);
  // Pairs leg for leg, in the order given: (O, NNN) and (NNN, O) are two.
  assert.deepEqual(b1.pairs, [{ a: "O", b: "NNN" }, { a: "NNN", b: "O" }]);
  assert.deepEqual(all.tickers, ["O", "VICI", "EPRT"]);
  assert.deepEqual(long.tickers, ["O", "VICI"]);
  assert.deepEqual(short.tickers, ["EPRT", "O"]);
  // GONE in b1 and in the Book's all and longs; LOST's pair.
  assert.deepEqual(c.leftOut, { members: 3, pairs: 1 });
  assert.equal(c.members, 3 + 0 + 3 + 2 + 2);
  assert.equal(c.pairs, 2);
  // No Book yet: three empty lists, so their ids are there from the start.
  assert.deepEqual(bookLists(null).map((l) => [l.id, l.tickers.length]), [["book:all", 0], ["book:long", 0], ["book:short", 0]]);
});

test("a list's digest: the same whatever its members' order, another when anything sent changes", () => {
  const base: Omit<CopiedList, "digest"> = { id: "b1", name: "N", enabled: false, kind: "list", tickers: ["O", "NNN"], pairs: [{ a: "O", b: "NNN" }] };
  const d = listDigest(base);
  assert.match(d, /^[0-9a-f]{40}$/);
  assert.equal(listDigest({ ...base, tickers: ["NNN", "O"] }), d);
  assert.equal(buildCopy([list({ tickers: ["ADC", "O"] })], null, symbolFor).lists[0].digest, buildCopy([list({ tickers: ["O", "ADC"] })], null, symbolFor).lists[0].digest);
  for (const changed of [
    { ...base, name: "M" }, { ...base, enabled: true }, { ...base, kind: "book" as const }, { ...base, id: "b2" },
    { ...base, tickers: ["O"] }, { ...base, pairs: [{ a: "NNN", b: "O" }] }, { ...base, pairs: [] },
  ]) assert.notEqual(listDigest(changed), d);
});

const row = (l: CopiedList, over: Partial<DigestRow> = {}): DigestRow => ({ id: l.id, digest: l.digest, source: "viz", members: l.tickers.length, pairs: l.pairs.length, webhookSet: false, ...over });

test("the plan: only the lists that differ are sent, the rest kept by id; gone ones counted; an alert portfolio's id not sent", () => {
  const mine = buildCopy([list(), list({ id: "b2", name: "Two" }), list({ id: "a1b2c3d4", name: "Clash" })], BOOK, symbolFor).lists;
  const [b1, b2, , all, long, short] = mine;
  const theirs = [
    row(b1), row(b2, { digest: "old" }), row(all), row(long), row(short),
    { id: "a1b2c3d4", digest: "", source: "alert", members: 2, pairs: 0, webhookSet: true },
    { id: "gone", digest: "x", source: "viz", members: 1, pairs: 0, webhookSet: true },
  ];
  const p = planCopy(mine, theirs);
  assert.deepEqual(p.send.map((l) => l.id), ["b2"]);
  assert.deepEqual(p.keepIds, ["b1", "book:all", "book:long", "book:short"]);
  assert.deepEqual([p.deletes, p.clashes, p.differing], [1, 1, 2]);
  // In step: nothing to send.
  const inStep = planCopy([b1], [row(b1)]);
  assert.deepEqual([inStep.send.length, inStep.differing], [0, 0]);
  // Nothing there yet: everything is sent.
  assert.equal(planCopy(mine, []).send.length, mine.length);
});

/** A fake AlertService holding the copy as ReplaceLists would. */
function fakeClient() {
  const rows = new Map<string, DigestRow>();
  const calls: { lists: CopiedList[]; complete: boolean; keepIds: string[] }[] = [];
  const hooks = new Map<string, string>();
  let down = false;
  const client: ListsClient = {
    async getListDigests() {
      if (down) throw new ClientError("/stockalert.alert.v1.AlertService/GetListDigests", Status.UNAVAILABLE, "No connection established");
      return { lists: [...rows.values()], portfolioWritesRefused: false, webhooksKept: 0 };
    },
    async replaceLists(req) {
      if (down) throw new ClientError("/stockalert.alert.v1.AlertService/ReplaceLists", Status.UNAVAILABLE, "No connection established");
      calls.push(req);
      const named = new Set([...req.lists.map((l) => l.id), ...req.keepIds]);
      let deleted = 0;
      for (const [id, r] of rows) if (r.source === "viz" && !named.has(id)) { rows.delete(id); deleted++; }
      for (const l of req.lists) rows.set(l.id, row(l, { webhookSet: hooks.has(l.id) }));
      return { written: req.lists.length, deleted, webhooksKept: 0, webhooksRestored: 0, refused: [] };
    },
    async setListWebhook({ id, url }) {
      if (!rows.has(id)) throw new ClientError("/stockalert.alert.v1.AlertService/SetListWebhook", Status.NOT_FOUND, "no list with this id in the alert app yet");
      if (url && !url.startsWith("https://discord.com/api/webhooks/")) throw new ClientError("/x", Status.INVALID_ARGUMENT, "not a Discord webhook URL (https://discord.com/api/webhooks/…)");
      if (url) hooks.set(id, url); else hooks.delete(id);
      rows.get(id)!.webhookSet = !!url;
      return { webhookSet: !!url };
    },
  };
  return { client, rows, calls, hooks, setDown: (v: boolean) => { down = v; } };
}

function setup() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "lists-copy-"));
  const file = path.join(dir, "baskets.json");
  fs.writeFileSync(file, JSON.stringify([list(), list({ id: "b2", name: "Two", tickers: ["EPRT", "GONE"] })]));
  const prefs = new Map<string, string>([[BOOK_PREF_KEY, JSON.stringify(BOOK)]]);
  const fake = fakeClient();
  const logs: string[] = [];
  let symbolsUp = true;
  const copy = new ListsCopy({
    file: () => file,
    readPref: (k) => prefs.get(k),
    knownSymbols: async () => { if (!symbolsUp) throw new Error("the listings didn't load"); return new Set(Object.values(SYMBOLS)); },
    symbolFor: (t) => ({ symbol: SYMBOLS[t] ?? null, tried: t }),
    client: fake.client,
    log: (l) => logs.push(l),
  });
  return { file, prefs, fake, logs, copy, setSymbols: (v: boolean) => { symbolsUp = v; } };
}

test("the job: the first write sends every list; then only what changed, the rest kept; a deleted list goes", async () => {
  const { file, prefs, fake, copy, logs } = setup();
  await copy.sync();
  assert.equal(fake.calls.length, 1);
  assert.deepEqual(fake.calls[0].lists.map((l) => l.id), ["b1", "b2", "book:all", "book:long", "book:short"]);
  assert.equal(fake.calls[0].complete, true);
  assert.deepEqual(copy.lastWrite && [copy.lastWrite.ok, copy.lastWrite.sent, copy.lastWrite.written], [true, 5, 5]);
  // In step: no write.
  await copy.sync();
  assert.equal(fake.calls.length, 1);
  assert.equal(copy.lastCheck?.differing, 0);
  // One list changed: only it is sent, the others named as kept.
  fs.writeFileSync(file, JSON.stringify([list({ name: "Renamed" }), list({ id: "b2", name: "Two", tickers: ["EPRT", "GONE"] })]));
  await copy.sync();
  assert.equal(fake.calls.length, 2);
  assert.deepEqual(fake.calls[1].lists.map((l) => l.id), ["b1"]);
  assert.deepEqual(fake.calls[1].keepIds, ["b2", "book:all", "book:long", "book:short"]);
  // The Book changed: only its lists that changed.
  prefs.set(BOOK_PREF_KEY, JSON.stringify({ ...BOOK, shorts: [] }));
  await copy.sync();
  assert.deepEqual(fake.calls[2].lists.map((l) => l.id), ["book:all", "book:short"]);
  // A list deleted in viz: nothing sent but the call, and the copy deletes it.
  fs.writeFileSync(file, JSON.stringify([list({ name: "Renamed" })]));
  await copy.sync();
  assert.deepEqual([fake.calls[3].lists.length, fake.rows.has("b2"), copy.lastWrite?.deleted], [0, false, 1]);
  // Log lines: counts and reasons only, never a list's name or a symbol.
  for (const l of logs) assert.doesNotMatch(l, /Net lease|Renamed|Two|EPRT|NNN|BBOX|VICI/);
});

test("the job: the alert app down is logged once and tried again on the next tick; a broken lists file writes nothing", async () => {
  const { file, fake, copy, logs, setSymbols } = setup();
  fake.setDown(true);
  await copy.sync();
  await copy.sync();
  assert.equal(copy.failing, true);
  assert.deepEqual(copy.lastWrite && [copy.lastWrite.ok, copy.lastWrite.error], [false, "UNAVAILABLE: No connection established"]);
  assert.equal(logs.filter((l) => l.includes("not written")).length, 1);
  // Back: the next tick writes it all.
  fake.setDown(false);
  await copy.sync();
  assert.equal(copy.failing, false);
  assert.equal(fake.calls.length, 1);
  assert.equal(fake.calls[0].lists.length, 5);
  assert.ok(logs.some((l) => /answers again \(after 2 failed tries\)/.test(l)));
  // The listings not loading: no write.
  setSymbols(false);
  await copy.sync();
  assert.equal(copy.lastWrite?.ok, false);
  setSymbols(true);
  // A lists file that is there but broken is not "no lists": nothing is written, nothing deleted.
  fs.writeFileSync(file, "{ broken");
  assert.throws(() => readListsStrict(file));
  await copy.sync();
  assert.equal(fake.calls.length, 1);
  assert.equal(fake.rows.has("b1"), true);
  assert.equal(copy.lastWrite?.ok, false);
});

test("sync runs one at a time: a call while one runs runs once more after it", async () => {
  const { fake, copy } = setup();
  await Promise.all([copy.sync(), copy.sync(), copy.sync()]);
  // The first wrote everything; the one run after found it in step.
  assert.equal(fake.calls.length, 1);
});

test("saving a list, a basket or deleting one asks for a write", async () => {
  const { file } = setup();
  let changes = 0;
  const app = express();
  app.use(express.json());
  registerListRoutes(app, {
    file: () => file, activeMode: () => "factset", isMode: (m) => m === "factset" || m === "bloomberg",
    knownSymbols: async () => new Set(), symbolFor: (t) => ({ symbol: null, tried: t }),
    onChange: () => { changes++; },
  });
  const server = app.listen(0);
  const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  const post = (p: string, body: unknown) => fetch(`${base}${p}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  try {
    await post("/api/baskets", { id: "b9", name: "Nine", tickers: ["O"] });
    await post("/api/lists", { id: "b9", name: "Nine", tickers: ["O"], pairs: [] });
    await post("/api/lists/b9/delete", {});
    await post("/api/lists/b9/delete", {}); // nothing deleted: no write
    await post("/api/baskets/b1/delete", {});
    assert.equal(changes, 4);
  } finally {
    server.close();
  }
});

test("the routes: the webhook answers only whether one is set; the status is counts only", async () => {
  const { copy, fake } = setup();
  const app = express();
  app.use(express.json());
  registerListCopyRoutes(app, copy, true);
  const server = app.listen(0);
  const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  const post = (p: string, body: unknown) => fetch(`${base}${p}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const hook = "https://discord.com/api/webhooks/1/zz-secret";
  try {
    // Not in the alert app yet: written first, then set.
    let r = await post("/api/lists/b1/webhook", { url: hook });
    assert.equal(r.status, 200);
    assert.deepEqual(await r.json(), { webhookSet: true });
    assert.equal(fake.hooks.get("b1"), hook);
    // The Book's lists by their ids (a colon in the path).
    r = await post(`/api/lists/${encodeURIComponent("book:long")}/webhook`, { url: hook });
    assert.deepEqual(await r.json(), { webhookSet: true });
    // Cleared.
    r = await post("/api/lists/b1/webhook", { url: "" });
    assert.deepEqual(await r.json(), { webhookSet: false });
    // Not a webhook: refused, and the answer doesn't carry it.
    r = await post("/api/lists/b1/webhook", { url: "https://example.com/zz-secret" });
    assert.equal(r.status, 400);
    assert.doesNotMatch(await r.text(), /zz-secret/);
    // A list viz doesn't have.
    r = await post("/api/lists/nope/webhook", { url: hook });
    assert.equal(r.status, 404);
    assert.equal((await post("/api/lists/b1/webhook", {})).status, 400);

    const status = await (await fetch(`${base}/api/lists/copy`)).text();
    const s = JSON.parse(status);
    assert.equal(s.on, true);
    assert.deepEqual(s.viz, { lists: 5, members: 3 + 1 + 3 + 2 + 2, pairs: 0, leftOut: { members: 3, pairs: 0 } });
    assert.deepEqual([s.alert.lists, s.alert.members, s.alert.webhooksSet, s.differing], [5, 11, 1, 0]);
    for (const secret of ["zz-secret", "Net lease", "Two", "EPRT", "NNN", "VICI", "book:"]) assert.ok(!status.includes(secret), secret);
    // The alert app down: the status says so, in counts.
    fake.setDown(true);
    const down = await (await fetch(`${base}/api/lists/copy`)).json();
    assert.equal(down.alert, null);
    assert.match(down.error, /UNAVAILABLE/);
  } finally {
    server.close();
  }
});
