// Importing the alert app's portfolios as viz's lists (docs/valuation-alerts-and-lists-plan.md, L3): the spelling rule
// (the Global Universe's join read backwards, else Charts' spelling, else as stored, each read back by the one rule),
// the dry run's counts, the order (viz's lists written before the alert side adopts them, with the copy held off), a
// re-run that skips what it has and adopts again, and "Lists that look the same": merge (the portfolio's id kept) and
// keep both (remembered). Symbols here are made up; nothing is read from or sent to the alert app.
// Run: npx tsx --tsconfig tsconfig.json --test scripts/lists-import.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "fs";
import os from "os";
import path from "path";
import express from "express";
import { asList, type SavedList } from "../shared/lists";
import { readStored } from "../server/lists";
import { ListsCopy } from "../server/lists/copy";
import {
  alertPortfoliosFrom, planImport, registerListImportRoutes, runImport, spellingRule,
  type AdoptResult, type AlertPortfolio, type ImportDeps,
} from "../server/lists/import";
import { keepBothInFile, mergeInFile, mergeLists, registerListReviewRoutes, similarLists } from "../server/lists/similar";

const tmpFile = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), "lists-import-")), "baskets.json");

// The alert app's listings and the Global Universe's join, made up:
//   ZQA      a US listing the universe holds as ZQA
//   ZQB.L    a London listing the universe holds as ZQB-GB (a FactSet code)
//   ZQC.BU   a Bucharest listing no universe row holds: Charts spells it ZQC.RO
//   ZQD.XX   a listing nobody's spelling reads back to (kept as stored)
//   ZQE      a universe row whose ticker reads back to another listing: Charts' spelling instead
//   ZQGONE   no listing (kept as stored; the copy leaves it out)
//   ZQOLD    no listing as stored, but the one rule reads it as ZQA (the copy sends ZQA)
const LISTINGS = [
  { symbol: "ZQA", exchange: "NYSE" }, { symbol: "ZQB.L", exchange: "LSE" }, { symbol: "ZQC.BU", exchange: "BUCHAREST" },
  { symbol: "ZQD.XX", exchange: "" }, { symbol: "ZQE", exchange: "NASDAQ" },
];
const UNIVERSE = [{ ticker: "ZQA", alertSymbol: "ZQA" }, { ticker: "ZQB-GB", alertSymbol: "ZQB.L" }, { ticker: "ZQE-OTHER", alertSymbol: "ZQE" }, { ticker: "ZQX", alertSymbol: null }];
const RULE: Record<string, string> = { ZQA: "ZQA", "ZQB-GB": "ZQB.L", "ZQC.RO": "ZQC.BU", "ZQE-OTHER": "ZQA", ZQE: "ZQE", ZQOLD: "ZQA" };
const symbolFor = (t: string) => RULE[t] ?? null;
const spell = spellingRule({ listings: LISTINGS, universe: UNIVERSE, symbolFor });

test("the spelling rule: the universe's ticker, else Charts' spelling, else as stored; each read back to the stored symbol", () => {
  assert.deepEqual(spell("zqa"), { ticker: "ZQA", how: "viz", copiesAs: "ZQA" });
  assert.deepEqual(spell("ZQB.L"), { ticker: "ZQB-GB", how: "viz", copiesAs: "ZQB.L" });
  assert.deepEqual(spell("ZQC.BU"), { ticker: "ZQC.RO", how: "charts", copiesAs: "ZQC.BU" });
  // The universe's ticker reads back to another listing: Charts' spelling (here the symbol itself) is taken.
  assert.deepEqual(spell("ZQE"), { ticker: "ZQE", how: "charts", copiesAs: "ZQE" });
  assert.deepEqual(spell("ZQD.XX"), { ticker: "ZQD.XX", how: "stored", copiesAs: null });
  assert.deepEqual(spell("ZQGONE"), { ticker: "ZQGONE", how: "noListing", copiesAs: null });
  assert.deepEqual(spell("ZQOLD"), { ticker: "ZQOLD", how: "noListing", copiesAs: "ZQA" });
});

const portfolio = (over: Partial<AlertPortfolio> = {}): AlertPortfolio => ({
  id: "a1b2c3d4", name: "Net lease", enabled: true, tickers: ["ZQA", "ZQB.L", "ZQGONE"], pairs: [{ a: "ZQB.L", b: "ZQA" }], webhookSet: true, ...over,
});

test("the alert app's own portfolios, from ListPortfolios and the digests: copies left out, the webhook never read", () => {
  const rows = [
    { portfolioId: "a1b2c3d4", name: " Net lease ", enabled: false, tickers: ["zqa", ""], pairs: [{ ticker1: "ZQA", ticker2: "zqb.l" }], discordWebhook: "https://discord.com/api/webhooks/1/zz-secret" },
    { portfolioId: "e5f6a7b8", name: "", tickers: [], pairs: [] },
    { portfolioId: "viz-copy", name: "A list", tickers: ["ZQA"] },
    { portfolioId: "not-in-digests", name: "Raced", tickers: [] },
  ];
  const digests = [
    { id: "a1b2c3d4", source: "alert", webhookSet: true }, { id: "e5f6a7b8", source: "alert", webhookSet: false }, { id: "viz-copy", source: "viz", webhookSet: true },
  ];
  const got = alertPortfoliosFrom(rows, digests);
  assert.deepEqual(got, [
    { id: "a1b2c3d4", name: "Net lease", enabled: false, tickers: ["ZQA"], pairs: [{ a: "ZQA", b: "ZQB.L" }], webhookSet: true },
    { id: "e5f6a7b8", name: "e5f6a7b8", enabled: true, tickers: [], pairs: [], webhookSet: false },
  ]);
  assert.doesNotMatch(JSON.stringify(got), /zz-secret|discord/i);
});

test("the plan: each portfolio a list with its id, name, Discord switch, members and pairs in viz's spellings; the counts", () => {
  const saved = [asList({ id: "basket-1", name: "Net lease", tickers: ["ZQA"] })!];
  const p = planImport(
    [portfolio(), portfolio({ id: "e5f6a7b8", name: "Second", enabled: false, tickers: ["ZQC.BU", "ZQD.XX", "ZQOLD"], pairs: [{ a: "ZQA", b: "ZQE" }, { a: "ZQGONE", b: "ZQGONE2" }], webhookSet: false })],
    saved, spell, { now: Date.UTC(2026, 11, 24), activeMode: "factset" },
  );
  assert.deepEqual(p.lists.map((l) => [l.id, l.name, l.alerts.enabled, l.tickers, l.pairs]), [
    // A saved list has the name: "(portfolio)" after it.
    ["a1b2c3d4", "Net lease (portfolio)", true, ["ZQA", "ZQB-GB", "ZQGONE"], [{ a: "ZQB-GB", b: "ZQA" }]],
    ["e5f6a7b8", "Second", false, ["ZQC.RO", "ZQD.XX", "ZQOLD"], [{ a: "ZQA", b: "ZQE" }, { a: "ZQGONE", b: "ZQGONE2" }]],
  ]);
  const [first, second] = p.lists;
  assert.deepEqual(first.imported, { from: "portfolio", at: "2026-12-24T00:00:00.000Z", asStored: ["ZQGONE"], keepApart: [] });
  assert.deepEqual(second.imported?.asStored, ["ZQD.XX", "ZQOLD", "ZQGONE", "ZQGONE2"]);
  assert.deepEqual([first.kind, first.dataMode, first.weighting], ["list", "factset", "market_cap"]);
  assert.deepEqual(p.adoptIds, ["a1b2c3d4", "e5f6a7b8"]);
  assert.deepEqual(p.counts, {
    portfolios: 2, holdings: 6, pairs: 3,
    holdingsBy: { viz: 2, charts: 1, stored: 1, noListing: 2 },
    legsBy: { viz: 3, charts: 1, stored: 0, noListing: 2 },
    copy: { same: 7, respelled: 1, leftOut: 4 },
    alreadyInViz: 0, notImportedClash: 0, toImport: 2, renamed: 1, pairsDropped: 0, webhooksSet: 1,
  });
  // The plan carries no webhook (it never had one).
  assert.doesNotMatch(JSON.stringify(p), /webhooks\//);
});

/** A fake alert side: the rows' sources, AdoptPortfolios as the Go handler plans it. */
function fakeAlert(ids: string[]) {
  const source = new Map(ids.map((id) => [id, "alert"]));
  const calls: { ids: string[]; fileIds: string[] }[] = [];
  let fail = false;
  let file = "";
  return {
    source, calls,
    setFail: (v: boolean) => { fail = v; },
    setFile: (f: string) => { file = f; },
    adopt: async (want: string[]): Promise<AdoptResult> => {
      calls.push({ ids: [...want], fileIds: readStored(file).map((x) => String(x.id)) });
      if (fail) throw new Error("UNAVAILABLE: no connection");
      let adopted = 0, already = 0, missing = 0;
      for (const id of want) {
        const s = source.get(id);
        if (!s) missing++;
        else if (s === "viz") already++;
        else { source.set(id, "viz"); adopted++; }
      }
      const alertLeft = [...source.values()].filter((s) => s !== "viz").length;
      return { adopted, already, missing, alertLeft, portfolioWritesRefused: alertLeft === 0 };
    },
  };
}

function deps(file: string, alert: ReturnType<typeof fakeAlert>, portfolios: AlertPortfolio[], over: Partial<ImportDeps> = {}): ImportDeps {
  alert.setFile(file);
  return {
    file: () => file, activeMode: () => "bloomberg",
    portfolios: async () => portfolios.filter((p) => alert.source.get(p.id) !== "viz"),
    spelling: async () => spell,
    adopt: alert.adopt,
    exclusive: (fn) => fn(),
    now: () => Date.UTC(2026, 11, 24),
    log: () => {},
    ...over,
  };
}

test("the dry run: counts only, nothing written, nothing adopted", async () => {
  const f = tmpFile();
  fs.writeFileSync(f, JSON.stringify([{ id: "basket-1", name: "Mine", tickers: ["ZQA"] }]));
  const alert = fakeAlert(["a1b2c3d4"]);
  const before = fs.readFileSync(f, "utf8");
  const r = await runImport(deps(f, alert, [portfolio()]), true);
  assert.equal(r.dryRun, true);
  assert.deepEqual([r.portfolios, r.holdings, r.pairs, r.toImport, r.alreadyInViz], [1, 3, 1, 1, 0]);
  assert.deepEqual(r.holdingsBy, { viz: 2, charts: 0, stored: 0, noListing: 1 });
  assert.equal(fs.readFileSync(f, "utf8"), before);
  assert.equal(alert.calls.length, 0);
  // Counts only: no name, no symbol.
  assert.doesNotMatch(JSON.stringify(r), /Net lease|ZQ|a1b2c3d4/);
});

test("the import: viz's lists written before the alert side adopts them; a re-run skips them and adopts again", async () => {
  const f = tmpFile();
  fs.writeFileSync(f, JSON.stringify([{ id: "basket-1", name: "Mine", tickers: ["ZQA"], weighting: "equal" }]));
  const alert = fakeAlert(["a1b2c3d4", "e5f6a7b8"]);
  const ps = [portfolio(), portfolio({ id: "e5f6a7b8", name: "Second", tickers: ["ZQC.BU"], pairs: [] })];
  const d = deps(f, alert, ps);

  // The alert side down: the lists are written all the same, and the error says so (and how many).
  alert.setFail(true);
  await assert.rejects(runImport(d, false), (e: Error & { written?: number }) => /didn't take them over/.test(e.message) && e.written === 2);
  assert.deepEqual(readStored(f).map((x) => x.id), ["basket-1", "a1b2c3d4", "e5f6a7b8"]);
  assert.deepEqual(readStored(f)[0], { id: "basket-1", name: "Mine", tickers: ["ZQA"], weighting: "equal" });
  // The adopt saw the lists in the file already.
  assert.deepEqual(alert.calls[0].fileIds, ["basket-1", "a1b2c3d4", "e5f6a7b8"]);

  // The re-run: nothing written again, both adopted.
  alert.setFail(false);
  const r = await runImport(d, false);
  assert.deepEqual([r.written, r.alreadyInViz, r.toImport], [0, 2, 0]);
  assert.deepEqual(r.adopt, { adopted: 2, already: 0, missing: 0, alertLeft: 0, portfolioWritesRefused: true });
  assert.equal(r.copyNow, "off");
  assert.equal(readStored(f).length, 3);

  // Once more: nothing of the alert app's is left to import; nothing written; the switch stays on.
  const again = await runImport(d, false);
  assert.deepEqual([again.portfolios, again.written, again.adopt?.adopted, again.adopt?.portfolioWritesRefused], [0, 0, 0, true]);
});

test("an id viz has that the import didn't make is never adopted; a broken lists file writes nothing", async () => {
  const f = tmpFile();
  fs.writeFileSync(f, JSON.stringify([{ id: "a1b2c3d4", name: "Someone else's", tickers: [] }]));
  const alert = fakeAlert(["a1b2c3d4"]);
  const r = await runImport(deps(f, alert, [portfolio()]), false);
  assert.deepEqual([r.written, r.notImportedClash, r.adopt?.adopted, r.adopt?.alertLeft], [0, 1, 0, 1]);
  assert.deepEqual(alert.calls[0].ids, []);
  fs.writeFileSync(f, "{ broken");
  await assert.rejects(runImport(deps(f, fakeAlert(["a1b2c3d4"]), [portfolio()]), false));
  assert.equal(fs.readFileSync(f, "utf8"), "{ broken");
});

test("the copy is held off while the lists are written and adopted; a sync asked for meanwhile runs after", async () => {
  const f = tmpFile();
  fs.writeFileSync(f, "[]");
  const order: string[] = [];
  const copy = new ListsCopy({
    file: () => f, readPref: () => undefined, knownSymbols: async () => new Set(), symbolFor: (t) => ({ symbol: null, tried: t }),
    client: {
      getListDigests: async () => { order.push("copy reads"); return { lists: [], portfolioWritesRefused: false, webhooksKept: 0 }; },
      replaceLists: async () => ({ written: 0, deleted: 0, webhooksKept: 0, webhooksRestored: 0, refused: [] }),
      setListWebhook: async () => ({ webhookSet: false }),
    },
    log: () => {},
  });
  const alert = fakeAlert(["a1b2c3d4"]);
  const d = deps(f, alert, [portfolio()], {
    exclusive: (fn) => copy.exclusive(fn),
    adopt: async (ids) => { order.push("adopt"); void copy.sync(); await new Promise((r) => setTimeout(r, 20)); order.push("adopted"); return alert.adopt(ids); },
    afterImport: async () => { await copy.sync(); },
  });
  const r = await runImport(d, false);
  assert.equal(r.copyNow, "written");
  // The sync asked for during the adopt waited for it.
  assert.equal(order.indexOf("copy reads") > order.indexOf("adopted"), true);
});

// ── Lists that look the same ─────────────────────────────────────────────────────────────────────────────────────

const L = (over: Record<string, unknown>): SavedList => asList({ tickers: [], ...over })!;
const IMP = (over: Record<string, unknown>) => L({ kind: "list", imported: { from: "portfolio", at: "2026-12-24T00:00:00Z", asStored: [], keepApart: [] }, ...over });

test("lists that look the same: each imported list beside the saved list sharing most of its names, over 80% of the smaller", () => {
  const lists = [
    IMP({ id: "a1b2c3d4", name: "Portfolio", tickers: ["A", "B", "C", "D", "E"] }),
    IMP({ id: "e5f6a7b8", name: "Far", tickers: ["X", "Y", "Z"] }),
    IMP({ id: "c0ffee00", name: "Imported twin", tickers: ["A", "B", "C", "D", "E"] }),
    L({ id: "basket-1", name: "Close", tickers: ["a", "B", "C", "D", "Q"] }), // 4 of 5
    L({ id: "basket-2", name: "Superset", tickers: ["A", "B", "C", "D", "E", "F", "G", "H", "I", "J"] }), // 5 of 5 (smaller)
    L({ id: "basket-3", name: "Some", tickers: ["X", "Y", "Q", "R"] }), // 2 of 3: not over 80%
    L({ id: "auto:sector:x", name: "Auto", tickers: ["A", "B", "C", "D", "E"] }),
    L({ id: "book:all", name: "Book", kind: "book", tickers: ["A", "B", "C", "D", "E"] }),
  ];
  assert.deepEqual(similarLists(lists), [
    { imported: "a1b2c3d4", other: "basket-2", shared: 5, importedSize: 5, otherSize: 10, overlap: 1 },
    { imported: "c0ffee00", other: "basket-2", shared: 5, importedSize: 5, otherSize: 10, overlap: 1 },
  ]);
  // Kept apart from the superset: the next closest is offered (4 of 5 is 80%, not over it: none).
  const apart = lists.map((l) => (l.id === "a1b2c3d4" ? { ...l, imported: { ...l.imported!, keepApart: ["basket-2"] } } : l));
  assert.deepEqual(similarLists(apart).map((p) => p.imported), ["c0ffee00"]);
  const closer = apart.map((l) => (l.id === "basket-1" ? { ...l, tickers: ["A", "B", "C", "D", "E", "Q"] } : l));
  assert.deepEqual(similarLists(closer).find((p) => p.imported === "a1b2c3d4")?.other, "basket-1");
});

test("merge: the imported list's id kept, the name and members picked, both lists' pairs, the other list deleted", () => {
  const f = tmpFile();
  const imported = { id: "a1b2c3d4", name: "Portfolio", tickers: ["A", "B", "C"], pairs: [{ a: "A", b: "B" }], alerts: { enabled: true }, kind: "list", weighting: "market_cap", imported: { from: "portfolio", at: "t", asStored: [], keepApart: [] } };
  const other = { id: "basket-2", name: "My basket", tickers: ["B", "C", "D"], pairs: [{ a: "A", b: "B" }, { a: "D", b: "C" }], weighting: "custom", customWeights: { B: 2 }, dataMode: "factset", createdAt: 5 };
  const third = { id: "basket-3", name: "Taken", tickers: ["Z"] };
  fs.writeFileSync(f, JSON.stringify([imported, other, third]));

  const both = mergeLists(imported, other, { name: "Merged", members: "both", now: 9 });
  assert.deepEqual([both.id, both.name, both.tickers, both.pairs], ["a1b2c3d4", "Merged", ["A", "B", "C", "D"], [{ a: "A", b: "B" }, { a: "D", b: "C" }]]);
  assert.deepEqual([both.weighting, both.customWeights, both.dataMode, both.createdAt, both.updatedAt], ["custom", { B: 2 }, "factset", 5, 9]);
  assert.deepEqual(both.alerts, { enabled: true });
  assert.deepEqual((both.imported as { merged: string[] }).merged, ["basket-2"]);
  assert.deepEqual(mergeLists(imported, other, { name: "x", members: "other", now: 9 }).tickers, ["B", "C", "D"]);
  assert.deepEqual(mergeLists(imported, other, { name: "x", members: "imported", now: 9 }).tickers, ["A", "B", "C"]);

  // In the file: a name another list has is refused, nothing written.
  assert.throws(() => mergeInFile(f, "a1b2c3d4", "basket-2", { name: "taken", members: "both", now: 9 }), /another list has this name/);
  assert.throws(() => mergeInFile(f, "basket-2", "a1b2c3d4", { name: "x", members: "both", now: 9 }), /isn't one the import made/);
  assert.equal(readStored(f).length, 3);
  // The other list's own name is free to take.
  const m = mergeInFile(f, "a1b2c3d4", "basket-2", { name: "My basket", members: "both", now: 9 });
  assert.equal(m.id, "a1b2c3d4");
  assert.deepEqual(readStored(f).map((x) => [x.id, x.name]), [["a1b2c3d4", "My basket"], ["basket-3", "Taken"]]);
});

test("keep both: remembered on the imported list, so the pair isn't offered again", () => {
  const f = tmpFile();
  fs.writeFileSync(f, JSON.stringify([
    { id: "a1b2c3d4", name: "Portfolio", tickers: ["A", "B"], imported: { from: "portfolio", at: "t", asStored: [], keepApart: [] } },
    { id: "basket-2", name: "Twin", tickers: ["A", "B"] },
  ]));
  const read = () => readStored(f).map(asList).filter((l): l is SavedList => !!l);
  assert.equal(similarLists(read()).length, 1);
  keepBothInFile(f, "a1b2c3d4", "basket-2");
  keepBothInFile(f, "a1b2c3d4", "basket-2");
  assert.deepEqual((read()[0].imported as { keepApart: string[] }).keepApart, ["basket-2"]);
  assert.equal(similarLists(read()).length, 0);
  assert.equal(read().length, 2);
});

test("the routes: the dry run by GET or POST, the import by POST only, the review's three", async () => {
  const f = tmpFile();
  fs.writeFileSync(f, JSON.stringify([{ id: "basket-2", name: "Twin", tickers: ["ZQA", "ZQB-GB", "ZQGONE"] }]));
  const alert = fakeAlert(["a1b2c3d4"]);
  let changes = 0;
  const app = express();
  app.use(express.json());
  registerListImportRoutes(app, deps(f, alert, [portfolio()]));
  registerListReviewRoutes(app, { file: () => f, onChange: () => { changes++; }, now: () => 9 });
  const server = app.listen(0);
  const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  const post = (p: string, body: unknown) => fetch(`${base}${p}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  try {
    const dry = await (await fetch(`${base}/api/lists/import-portfolios`)).json();
    assert.deepEqual([dry.dryRun, dry.toImport], [true, 1]);
    assert.equal((await post("/api/lists/import-portfolios", {})).status, 400);
    assert.equal((await (await post("/api/lists/import-portfolios", { dryRun: true })).json()).dryRun, true);
    assert.equal(alert.calls.length, 0);
    const done = await (await post("/api/lists/import-portfolios", { dryRun: false })).json();
    assert.deepEqual([done.written, done.adopt.adopted], [1, 1]);
    const sim = await (await fetch(`${base}/api/lists/similar`)).json();
    assert.deepEqual(sim.pairs, [{ imported: "a1b2c3d4", other: "basket-2", shared: 3, importedSize: 3, otherSize: 3, overlap: 1 }]);
    assert.equal((await post("/api/lists/merge", { imported: "a1b2c3d4" })).status, 400);
    assert.equal((await post("/api/lists/merge", { imported: "a1b2c3d4", other: "gone", name: "x", members: "both" })).status, 404);
    assert.equal((await post("/api/lists/keep-both", { imported: "a1b2c3d4", other: "basket-2" })).status, 200);
    assert.deepEqual((await (await fetch(`${base}/api/lists/similar`)).json()).pairs, []);
    const merged = await (await post("/api/lists/merge", { imported: "a1b2c3d4", other: "basket-2", name: "Twin", members: "other" })).json();
    assert.equal(merged.list.id, "a1b2c3d4");
    assert.deepEqual(readStored(f).map((x) => x.id), ["a1b2c3d4"]);
    assert.equal(changes, 2);
  } finally {
    server.close();
  }
});
