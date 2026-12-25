// The Lists page and the list pickers (docs/valuation-alerts-and-lists-plan.md, L4): what a picker sends the alert
// engine (alert symbols, pairs only when both legs have one, a missing list is nobody), the page's edits (pairs keep
// their leg order, names stay unique, the symbols are never stored), the import's counts (no names), Direction Ranks'
// pair marks, the Book's Discord switches, and the routes the page reads (never a webhook).
// Made-up symbols only (ZQ…).
// Run: npx tsx --tsconfig tsconfig.json --test scripts/lists-pickers.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "fs";
import os from "os";
import path from "path";
import express from "express";
import {
  addPair,
  autoGroupOf,
  autoShortName,
  importCountLines,
  inAlertAppText,
  listBody,
  listIdOfKey,
  listKey,
  listPairMarks,
  nameProblem,
  newList,
  parseMembers,
  pickedList,
  pickedLists,
  removePair,
  whyNotInAlertApp,
  type ImportCounts,
  type ListView,
} from "../client/src/stock-alerts/viz/lists/lists-model";
import { registerListRoutes, readStored, setListAlerts } from "../server/lists";
import { BOOK_PREF_KEY, BOOK_SWITCH_KEY, bookLists, buildCopy, isBookListId, readBookSwitches, registerListCopyRoutes, type ListsCopy } from "../server/lists/copy";

const view = (over: Partial<ListView> = {}): ListView => ({
  id: "l1",
  name: "Zq one",
  tickers: ["ZQA", "ZQB", "ZQC"],
  pairs: [{ a: "ZQA", b: "ZQB" }, { a: "ZQC", b: "ZQA" }],
  alerts: { enabled: false },
  kind: "list",
  symbols: {
    members: [{ ticker: "ZQA", symbol: "ZQA-US" }, { ticker: "ZQB", symbol: "ZQB.L" }, { ticker: "ZQC", symbol: null, tried: "ZQC-US" }],
    pairs: [
      { a: { ticker: "ZQA", symbol: "ZQA-US" }, b: { ticker: "ZQB", symbol: "ZQB.L" } },
      { a: { ticker: "ZQC", symbol: null, tried: "ZQC-US" }, b: { ticker: "ZQA", symbol: "ZQA-US" } },
    ],
    inAlertApp: 2,
    of: 3,
  },
  ...over,
});

test("a picked list: alert symbols for the engine, pairs only when both legs have one (order kept), what's missing", () => {
  const p = pickedList(view());
  assert.equal(p.portfolioId, "l1");
  assert.equal(p.key, "basket:l1");
  assert.deepEqual(p.tickers, ["ZQA-US", "ZQB.L"]);
  assert.deepEqual(p.pairs, [{ ticker1: "ZQA-US", ticker2: "ZQB.L" }]);
  assert.equal(p.members, 3);
  assert.deepEqual(p.names, ["ZQA", "ZQB", "ZQC"]);
  assert.deepEqual(p.missing.map((m) => m.ticker), ["ZQC"]);
  // The alert app didn't answer: nothing to send, never everything.
  const none = pickedList(view({ symbols: null }));
  assert.deepEqual([none.tickers, none.pairs], [[], []]);
  assert.equal(inAlertAppText(null), "alert symbols unknown: the alert app didn't answer");
  assert.equal(inAlertAppText(view().symbols), "2 of 3 in the alert app");
});

test("the pickers' lists: the Book's three first, then saved lists by name; keys and ids both ways", () => {
  const book = (["book:all", "book:long", "book:short"] as const).map((id) => view({ id, name: id, kind: "book", symbols: null }));
  const got = pickedLists({ lists: [view({ id: "b", name: "Zq b" }), view({ id: "a", name: "Zq a" })], book });
  assert.deepEqual(got.map((l) => l.portfolioId), ["book:all", "book:long", "book:short", "a", "b"]);
  assert.deepEqual(got.map((l) => l.kind), ["book", "book", "book", "list", "list"]);
  assert.deepEqual(pickedLists(undefined), []);
  for (const id of ["book:all", "book:long", "book:short", "a-uuid", "auto:subindustry:Net Lease:country:UNITED STATES"]) assert.equal(listIdOfKey(listKey(id)), id);
  assert.equal(listIdOfKey("__all__"), null);
  // The auto baskets come last, as kind "auto", keyed as baskets (the Universe picker folds them by their name's prefix).
  const auto = [view({ id: "auto:tag:c_theme1:Income", name: "Auto Tag: Theme › Income", kind: "auto" })];
  const withAuto = pickedLists({ lists: [view({ id: "a", name: "Zq a" })], book, auto });
  assert.deepEqual(withAuto.slice(-1).map((l) => [l.portfolioId, l.kind, l.key]), [["auto:tag:c_theme1:Income", "auto", "basket:auto:tag:c_theme1:Income"]]);
  assert.equal(pickedList(view({ id: "b1", kind: "auto" })).kind, "list"); // only an auto id is an auto basket
  assert.deepEqual([autoGroupOf("Auto Tag: Theme › Income"), autoShortName("Auto Tag: Theme › Income"), autoShortName("Auto Sub: Net Lease (UK)")], ["Auto Tag", "Theme › Income", "Net Lease (UK)"]);
  assert.ok(isBookListId("book:long") && !isBookListId("basket:book:long"));
});

test("the page's edits: names typed in, pairs in the order given, unique names, symbols never sent", () => {
  assert.deepEqual(parseMembers(" zqa, ZQB\nzqa;zqd  ", ["ZQB"]), ["ZQA", "ZQD"]);
  let r = addPair([], "zqb", "zqa");
  assert.deepEqual(r, { pairs: [{ a: "ZQB", b: "ZQA" }], error: null });
  r = addPair(r.pairs, "ZQA", "ZQB");
  assert.deepEqual(r.pairs, [{ a: "ZQB", b: "ZQA" }, { a: "ZQA", b: "ZQB" }], "the other way round is another ratio");
  assert.match(addPair(r.pairs, "ZQB", "ZQA").error!, /there already/);
  assert.match(addPair(r.pairs, "ZQA", "zqa").error!, /two different/);
  assert.deepEqual(removePair(r.pairs, 0), [{ a: "ZQA", b: "ZQB" }]);
  const lists = [{ id: "a", name: "Zq a" }, { id: "b", name: "Zq b" }];
  assert.equal(nameProblem("  ", lists, null), "a list needs a name");
  assert.match(nameProblem("zq A", lists, "b")!, /another list/);
  assert.equal(nameProblem("Zq a", lists, "a"), null, "its own name");
  const l = newList("n1", "  Zq new ", 5);
  assert.deepEqual([l.name, l.tickers, l.pairs, l.alerts, l.kind, l.weighting, l.volLookback], ["Zq new", [], [], { enabled: false }, "list", "market_cap", 60]);
  const body = listBody(view({ weighting: "equal" }), { tickers: ["ZQA"] }, 9);
  assert.equal("symbols" in body, false);
  assert.deepEqual([body.tickers, body.weighting, body.updatedAt, body.pairs.length], [["ZQA"], "equal", 9, 2]);
  assert.equal(whyNotInAlertApp({ ticker: "ZQC", symbol: null, tried: "ZQC-US" }), "no listing in the alert app (looked for ZQC-US)");
  assert.match(whyNotInAlertApp({ ticker: "ZQC", symbol: null }, { from: "portfolio", at: "", asStored: ["ZQC"], keepApart: [] }), /^kept as the portfolio stored it/);
});

test("the import's counts as the page shows them: counts only", () => {
  const c: ImportCounts = {
    portfolios: 3, holdings: 40, pairs: 4,
    holdingsBy: { viz: 30, charts: 6, stored: 1, noListing: 3 },
    legsBy: { viz: 8, charts: 0, stored: 0, noListing: 0 },
    copy: { same: 41, respelled: 0, leftOut: 3 },
    alreadyInViz: 1, notImportedClash: 0, toImport: 2, renamed: 1, pairsDropped: 0, webhooksSet: 2,
  };
  const text = importCountLines(c).join("\n");
  assert.match(text, /^3 of the alert app's own portfolios: 40 holdings, 4 pairs, 2 with a webhook/);
  assert.match(text, /30 in viz's spelling, 6 in Charts', 1 kept as stored \(a listing\), 3 without a listing/);
  assert.match(text, /2 to import, 1 renamed/);
  assert.match(text, /1 imported before/);
  assert.doesNotMatch(text, /clash|share an id/);
});

test("Direction Ranks: lists' pairs marked with their names", () => {
  const marks = listPairMarks([{ name: "Zq one", pairs: [{ a: "ZQA", b: "ZQB" }] }, { name: "Zq two", pairs: [{ a: "ZQA", b: "ZQB" }, { a: "ZQB", b: "ZQA" }] }]);
  assert.deepEqual([...marks], [["ZQA/ZQB", ["Zq one", "Zq two"]], ["ZQB/ZQA", ["Zq two"]]]);
});

test("the Book's Discord switches: off unless set, read safely, carried into the copy", () => {
  assert.deepEqual(readBookSwitches(undefined), {});
  assert.deepEqual(readBookSwitches("not json"), {});
  assert.deepEqual(readBookSwitches(JSON.stringify({ "book:long": true, "book:all": "yes", other: true })), { "book:long": true });
  const book = { longs: [{ t: "ZQA" }], shorts: [{ t: "ZQB" }] };
  assert.deepEqual(bookLists(book).map((l) => l.alerts.enabled), [false, false, false]);
  assert.deepEqual(bookLists(book, { "book:long": true }).map((l) => [l.id, l.alerts.enabled]), [["book:all", false], ["book:long", true], ["book:short", false]]);
  const copy = buildCopy([], book, (t) => `${t}-US`, { "book:short": true });
  assert.deepEqual(copy.lists.map((l) => [l.id, l.enabled]), [["book:all", false], ["book:long", false], ["book:short", true]]);
});

const tmpFile = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), "lists-pickers-")), "baskets.json");

test("the routes: lists with the Book's three; one list's Discord switch (saved or the Book's); the alert app's status without a webhook", async () => {
  const f = tmpFile();
  fs.writeFileSync(f, JSON.stringify([{ id: "l1", name: "Zq one", tickers: ["ZQA"], weighting: "equal", rebalance: "monthly", customWeights: {}, volLookback: 60, createdAt: 1, updatedAt: 2 }]));
  assert.equal(setListAlerts(f, "nope", true), false);
  const prefs = new Map<string, string>([[BOOK_PREF_KEY, JSON.stringify({ longs: [{ t: "ZQA" }], shorts: [] })]]);
  let changes = 0;
  const app = express();
  app.use(express.json());
  registerListRoutes(app, {
    file: () => f, activeMode: () => "bloomberg", isMode: (m) => m === "bloomberg",
    knownSymbols: async () => new Set(["ZQA-US"]),
    symbolFor: (t, known) => (known.has(`${t}-US`) ? { symbol: `${t}-US`, tried: `${t}-US` } : { symbol: null, tried: t }),
    onChange: () => { changes++; },
    book: {
      lists: () => bookLists(JSON.parse(prefs.get(BOOK_PREF_KEY)!), readBookSwitches(prefs.get(BOOK_SWITCH_KEY))),
      isBookId: isBookListId,
      setEnabled: (id, on) => prefs.set(BOOK_SWITCH_KEY, JSON.stringify({ ...readBookSwitches(prefs.get(BOOK_SWITCH_KEY)), [id]: on })),
    },
  });
  const hook = "https://discord.com/api/webhooks/1/zz-secret";
  const digests = {
    lists: [
      { id: "l1", digest: "d", source: "viz", members: 1, pairs: 0, webhookSet: true },
      { id: "p-own", digest: "", source: "alert", members: 4, pairs: 0, webhookSet: true },
    ],
    portfolioWritesRefused: false,
    webhooksKept: 0,
  };
  let up = true;
  const fakeCopy = { status: async () => ({}) } as unknown as ListsCopy;
  registerListCopyRoutes(app, fakeCopy, true, { getListDigests: async () => { if (!up) throw new Error("UNAVAILABLE"); return digests; } });
  const server = app.listen(0);
  const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  const post = (p: string, body: unknown) => fetch(`${base}${p}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  try {
    const plain = await (await fetch(`${base}/api/lists`)).json();
    assert.equal("book" in plain, false, "the Book only when asked");
    const got = await (await fetch(`${base}/api/lists?book=1`)).json();
    assert.deepEqual(got.book.map((l: ListView) => [l.id, l.kind, l.tickers]), [["book:all", "book", ["ZQA"]], ["book:long", "book", ["ZQA"]], ["book:short", "book", []]]);
    assert.equal(got.book[0].symbols.members[0].symbol, "ZQA-US");
    assert.equal(got.lists[0].alerts.enabled, false);

    assert.equal((await post("/api/lists/l1/alerts", { enabled: "yes" })).status, 400);
    assert.equal((await post("/api/lists/nope/alerts", { enabled: true })).status, 404);
    assert.deepEqual(await (await post("/api/lists/l1/alerts", { enabled: true })).json(), { enabled: true });
    const stored = readStored(f)[0];
    assert.deepEqual([stored.alerts, stored.weighting, stored.tickers], [{ enabled: true }, "equal", ["ZQA"]], "only the switch changes");
    assert.deepEqual(await (await post(`/api/lists/${encodeURIComponent("book:long")}/alerts`, { enabled: true })).json(), { enabled: true });
    assert.deepEqual(readBookSwitches(prefs.get(BOOK_SWITCH_KEY)), { "book:long": true });
    assert.equal(readStored(f).length, 1, "the Book's switch isn't a saved list");
    assert.equal(changes, 2);
    const again = await (await fetch(`${base}/api/lists?book=1&symbols=0`)).json();
    assert.deepEqual(again.book.map((l: ListView) => l.alerts.enabled), [false, true, false]);

    const raw = await (await fetch(`${base}/api/lists/alert-status`)).text();
    const s = JSON.parse(raw);
    assert.deepEqual(s.lists, { l1: { webhookSet: true, members: 1, pairs: 0 } }, "viz's rows only, by id");
    assert.equal(s.alertOwn, 1);
    assert.equal(s.portfolioWritesRefused, false);
    for (const secret of ["zz-secret", hook, "p-own"]) assert.ok(!raw.includes(secret), secret);
    up = false;
    const down = await (await fetch(`${base}/api/lists/alert-status`)).json();
    assert.equal(down.lists, null);
    assert.match(down.error, /didn't answer/);
  } finally {
    server.close();
  }
});
