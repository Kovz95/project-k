// Universe › Workbook "Group by" (docs/universe-group-by-plan.md §6.1, §7):
// the classification tree, merged one-child chains, order, sums, folding.
// Universe › Global pages the drawn list (§12): pageOfDraw.
// Universe › Baskets groups each basket's members (§13): memberRowLookup, basketGroups.
// Universe › Basket Performance groups a basket's member table (§14): groups ordered by an average.
// Run: npx tsx --test scripts/universe-groups.test.ts
import test from "node:test";
import assert from "node:assert/strict";
import {
  BLANK_GROUP,
  allGroupKeys,
  buildClassGroups,
  drawPageCount,
  flattenGroups,
  groupKeyOf,
  pageOfDraw,
  pathKeysOf,
  type DrawItem,
  type GroupNode,
} from "@/lib/universeGroups";
import { memberRowLookup } from "@/lib/scopeResolve";
import { basketGroupKey, basketGroupKeys, basketMemberTree, fixedBasketWeights, memberPathKeys } from "@/lib/basketGroups";

const LEVELS = ["economy", "sector", "subsector", "industryGroup", "industry", "subindustry"];

interface Row { ticker: string; adv?: number | null; economy?: string; sector?: string; subsector?: string; industryGroup?: string; industry?: string; subindustry?: string }

const reit = (ticker: string, sub: string, adv: number | null = null): Row => ({
  ticker, adv,
  economy: "Finance", sector: "Real Estate", subsector: "Real Estate Investment Trusts (REITs)",
  industryGroup: "Equity REITs", industry: "Equity REITs", subindustry: sub,
});
const util = (ticker: string, ig: string, ind: string, sub: string, adv: number | null = null): Row => ({
  ticker, adv,
  economy: "Utilities", sector: "Utilities", subsector: "Energy Utilities", industryGroup: ig, industry: ind, subindustry: sub,
});

// FactSet RBICS-shaped rows, in the order a sorted table would hand them over.
const ROWS: Row[] = [
  reit("AVB", "Apartment Equity REITs", 300),
  reit("O", "NNN Equity REITs", 400),
  reit("EQR", "Apartment Equity REITs", 200),
  reit("ADC", "NNN Equity REITs", null),
  util("DUK", "Electric Utilities", "US Regional Electric", "US Southeast Electric", 500),
  util("NEE", "Electric Utilities", "US Regional Electric", "US Southeast Electric", 900),
  util("ATO", "Natural Gas Utilities", "US Natural Gas Utilities", "US Natural Gas Utilities", 100),
  { ticker: "AWK", adv: 50, economy: "Utilities", sector: "Utilities", subsector: "Water Utilities", industryGroup: "US Water", industry: "US Water", subindustry: "US Water" },
];

const leaves = <R,>(tree: GroupNode<R>[]): GroupNode<R>[] => tree.flatMap((n) => (n.children.length ? leaves(n.children) : [n]));
const tickersOf = (rows: Row[]) => rows.map((r) => r.ticker);

test("nested to the deepest level: every row sits in exactly one leaf, counts add up", () => {
  const tree = buildClassGroups(ROWS, LEVELS);
  const leafRows = leaves(tree).flatMap((l) => l.rows);
  assert.equal(leafRows.length, ROWS.length);
  assert.deepEqual(new Set(tickersOf(leafRows)), new Set(tickersOf(ROWS)));
  const check = (nodes: GroupNode<Row>[]) => {
    for (const n of nodes) {
      assert.equal(n.count, n.rows.length);
      if (n.children.length) {
        assert.equal(n.children.reduce((a, c) => a + c.count, 0), n.count, `children of ${n.trail.join(" › ")} add up`);
        check(n.children);
      }
    }
  };
  check(tree);
  assert.equal(tree.reduce((a, n) => a + n.count, 0), ROWS.length);
});

test("one-child chains merge into one header, and a repeated name is drawn once", () => {
  const tree = buildClassGroups(ROWS, LEVELS);
  assert.deepEqual(tree.map((n) => n.trail), [
    // Finance › Real Estate › REITs › Equity REITs › Equity REITs: one header, "Equity REITs" once.
    ["Finance", "Real Estate", "Real Estate Investment Trusts (REITs)", "Equity REITs"],
    // Utilities (economy) › Utilities (sector): drawn once; two subsectors below, so the chain stops there.
    ["Utilities"],
  ]);
  const [fin, utl] = tree;
  assert.deepEqual(fin.levels, ["economy", "sector", "subsector", "industryGroup", "industry"]);
  assert.deepEqual(fin.children.map((c) => c.trail), [["Apartment Equity REITs"], ["NNN Equity REITs"]]);
  assert.deepEqual(utl.levels, ["economy", "sector"]);
  assert.deepEqual(utl.children.map((c) => c.trail), [["Energy Utilities"], ["Water Utilities", "US Water"]]);
  const energy = utl.children[0];
  assert.deepEqual(energy.children.map((c) => c.trail), [
    ["Electric Utilities", "US Regional Electric", "US Southeast Electric"],
    ["Natural Gas Utilities", "US Natural Gas Utilities"],
  ]);
  // A merged header is keyed at the deepest level it stands for.
  assert.equal(fin.key, groupKeyOf([
    ["economy", "Finance"], ["sector", "Real Estate"], ["subsector", "Real Estate Investment Trusts (REITs)"],
    ["industryGroup", "Equity REITs"], ["industry", "Equity REITs"],
  ]));
});

test("rows keep the table's order inside each group", () => {
  const tree = buildClassGroups(ROWS, LEVELS);
  const apt = tree[0].children[0];
  assert.deepEqual(tickersOf(apt.rows), ["AVB", "EQR"]);
  const nnn = tree[0].children[1];
  assert.deepEqual(tickersOf(nnn.rows), ["O", "ADC"]);
});

test("flat grouping: one level, one header per value, no merging across levels", () => {
  const tree = buildClassGroups(ROWS, ["industryGroup"]);
  assert.deepEqual(tree.map((n) => n.values[0]), ["Electric Utilities", "Equity REITs", "Natural Gas Utilities", "US Water"]);
  assert.ok(tree.every((n) => n.children.length === 0 && n.levels.length === 1));
  assert.equal(tree[1].count, 4);
});

test("each depth gives the expected headers", () => {
  assert.deepEqual(buildClassGroups(ROWS, LEVELS.slice(0, 1)).map((n) => n.trail), [["Finance"], ["Utilities"]]);
  // Down to Sector: each economy has one sector, so each merges into one header.
  const toSector = buildClassGroups(ROWS, LEVELS.slice(0, 2));
  assert.deepEqual(toSector.map((n) => n.trail), [["Finance", "Real Estate"], ["Utilities"]]);
  assert.ok(toSector.every((n) => n.children.length === 0));
  // Finance chain, Apartment, NNN, Utilities, Energy, Electric chain, Natural Gas chain, Water chain.
  assert.equal(allGroupKeys(buildClassGroups(ROWS, LEVELS)).length, 8);
});

test("blank values go to the \"—\" group, listed last", () => {
  const rows: Row[] = [{ ticker: "ZZZ", sector: "" }, { ticker: "AAA", sector: "Utilities" }, { ticker: "BBB", sector: "  " }, { ticker: "CCC" }];
  const tree = buildClassGroups(rows, ["sector"]);
  assert.deepEqual(tree.map((n) => n.values[0]), ["Utilities", BLANK_GROUP]);
  assert.deepEqual(tickersOf(tree[1].rows), ["ZZZ", "BBB", "CCC"]);
  // Still last when ordered by a sum, either way.
  for (const dir of ["asc", "desc"] as const) {
    const ordered = buildClassGroups(rows, ["sector"], { sums: { adv: () => 1 }, order: { sum: "adv", dir } });
    assert.equal(ordered[ordered.length - 1].values[0], BLANK_GROUP);
  }
});

test("Bloomberg BICS rows (copied levels hidden) make no duplicate headers", () => {
  // BICS: economy = sector and subsector = industryGroup; the page passes only the visible levels.
  const bics = [
    { ticker: "A", economy: "Real Estate", sector: "Real Estate", subsector: "REITs", industryGroup: "REITs", industry: "REITs", subindustry: "Office REITs" },
    { ticker: "B", economy: "Real Estate", sector: "Real Estate", subsector: "REITs", industryGroup: "REITs", industry: "REITs", subindustry: "Retail REITs" },
  ];
  const visible = ["sector", "industryGroup", "industry", "subindustry"];
  const tree = buildClassGroups(bics, visible);
  assert.deepEqual(tree.map((n) => n.trail), [["Real Estate", "REITs"]]);
  assert.deepEqual(tree[0].levels, ["sector", "industryGroup", "industry"]);
  assert.deepEqual(tree[0].children.map((c) => c.trail), [["Office REITs"], ["Retail REITs"]]);
});

test("keys: stable across sorts, different for the same name at two levels", () => {
  const a = allGroupKeys(buildClassGroups(ROWS, LEVELS));
  const b = allGroupKeys(buildClassGroups([...ROWS].reverse(), LEVELS));
  assert.deepEqual(new Set(a), new Set(b));
  const ig = groupKeyOf([["industryGroup", "Equity REITs"]]);
  const ind = groupKeyOf([["industry", "Equity REITs"]]);
  assert.notEqual(ig, ind);
  // A header's key is one of its rows' path keys, so opening a row's path opens it.
  const tree = buildClassGroups(ROWS, LEVELS);
  for (const leaf of leaves(tree)) for (const r of leaf.rows) assert.ok(pathKeysOf(r, LEVELS).includes(leaf.key));
  for (const top of tree) for (const r of top.rows) assert.ok(pathKeysOf(r, LEVELS).includes(top.key));
});

test("sums skip missing values and count the known ones", () => {
  const tree = buildClassGroups(ROWS, LEVELS, { sums: { adv: (r) => r.adv } });
  const fin = tree[0];
  assert.deepEqual(fin.sums.adv, { total: 900, known: 3 });
  const nnn = fin.children[1];
  assert.deepEqual(nnn.sums.adv, { total: 400, known: 1 });
  const none = buildClassGroups([{ ticker: "X", sector: "S", adv: null }], ["sector"], { sums: { adv: (r: Row) => r.adv } });
  assert.deepEqual(none[0].sums.adv, { total: 0, known: 0 });
});

test("ordered by a sum: biggest first when descending, smallest first when ascending, no-value groups last", () => {
  const rows: Row[] = [
    { ticker: "A", sector: "Alpha", adv: 10 },
    { ticker: "B", sector: "Beta", adv: 30 },
    { ticker: "C", sector: "Gamma", adv: null },
    { ticker: "D", sector: "Delta", adv: 20 },
  ];
  const sums = { adv: (r: Row) => r.adv };
  const desc = buildClassGroups(rows, ["sector"], { sums, order: { sum: "adv", dir: "desc" } });
  assert.deepEqual(desc.map((n) => n.values[0]), ["Beta", "Delta", "Alpha", "Gamma"]);
  const asc = buildClassGroups(rows, ["sector"], { sums, order: { sum: "adv", dir: "asc" } });
  assert.deepEqual(asc.map((n) => n.values[0]), ["Alpha", "Delta", "Beta", "Gamma"]);
  // Nested: every level follows the order (Utilities 1,550 vs Finance 900; Apartment 500 vs NNN 400).
  const nestedDesc = buildClassGroups(ROWS, LEVELS, { sums: { adv: (r) => r.adv }, order: { sum: "adv", dir: "desc" } });
  assert.deepEqual(nestedDesc.map((n) => n.values[0]), ["Utilities", "Finance"]);
  assert.deepEqual(nestedDesc[1].children.map((c) => c.values[0]), ["Apartment Equity REITs", "NNN Equity REITs"]);
  const nestedAsc = buildClassGroups(ROWS, LEVELS, { sums: { adv: (r) => r.adv }, order: { sum: "adv", dir: "asc" } });
  assert.deepEqual(nestedAsc.map((n) => n.values[0]), ["Finance", "Utilities"]);
  assert.deepEqual(nestedAsc[0].children.map((c) => c.values[0]), ["NNN Equity REITs", "Apartment Equity REITs"]);
});

test("folding: a folded header hides its subtree; the headers under it keep their state", () => {
  const tree = buildClassGroups(ROWS, LEVELS);
  const all = flattenGroups(tree, () => false);
  assert.equal(all.filter((d) => d.kind === "row").length, ROWS.length);
  assert.equal(all.filter((d) => d.kind === "group").length, 8);
  // Rows sit one level deeper than their header.
  const firstRow = all.findIndex((d) => d.kind === "row");
  assert.equal(all[firstRow].depth, all[firstRow - 1].depth + 1);

  const utl = tree[1];
  const elec = utl.children[0].children[0];
  const collapsed = new Set([elec.key]);
  const withElecFolded = flattenGroups(tree, (k) => collapsed.has(k));
  assert.equal(withElecFolded.filter((d) => d.kind === "row").length, ROWS.length - 2);

  collapsed.add(utl.key);
  const withUtlFolded = flattenGroups(tree, (k) => collapsed.has(k));
  assert.deepEqual(withUtlFolded.filter((d) => d.kind === "group").map((d) => (d as { node: GroupNode<Row> }).node.key), [tree[0].key, tree[0].children[0].key, tree[0].children[1].key, utl.key]);

  // Opening Utilities again shows Electric still folded.
  collapsed.delete(utl.key);
  assert.deepEqual(flattenGroups(tree, (k) => collapsed.has(k)), withElecFolded);

  // Collapse all: only the top-level headers.
  const every = new Set(allGroupKeys(tree));
  assert.deepEqual(flattenGroups(tree, (k) => every.has(k)).map((d) => d.kind), ["group", "group"]);
});

test("no levels or no rows: nothing to draw", () => {
  assert.deepEqual(buildClassGroups(ROWS, []), []);
  assert.deepEqual(buildClassGroups([], LEVELS), []);
  assert.deepEqual(flattenGroups([], () => false), []);
});

test("pages: every line once across pages; a page inside a group repeats its headers, marked continued", () => {
  const tree = buildClassGroups(ROWS, LEVELS);
  const items = flattenGroups(tree, () => false); // 8 headers + 8 rows = 16 lines
  assert.equal(items.length, 16);
  for (const size of [1, 3, 5, 7, 16, 40]) {
    const pages = drawPageCount(items, size);
    assert.equal(pages, Math.max(1, Math.ceil(16 / size)));
    const seen: DrawItem<Row>[] = [];
    for (let p = 0; p < pages; p++) {
      const page = pageOfDraw(items, p, size);
      const own = page.filter((d) => !d.continued);
      assert.ok(own.length <= size, `page ${p} at size ${size} holds at most ${size} own lines`);
      seen.push(...own.map(({ continued: _c, ...d }) => d as DrawItem<Row>));
      // Continued headers come first, one per depth from 0 down, and lead into the page's first own line.
      const lead = page.filter((d) => d.continued);
      assert.deepEqual(lead.map((d) => d.depth), lead.map((_, i) => i));
      if (own.length) assert.equal(lead.length, p === 0 ? 0 : own[0].depth);
      // Each continued header is the nearest header above the page at its depth.
      for (const h of lead) {
        const start = p * size;
        const nearest = [...items.slice(0, start)].reverse().find((d) => d.kind === "group" && d.depth === h.depth);
        assert.equal((h as { node: GroupNode<Row> }).node.key, (nearest as { node: GroupNode<Row> }).node.key);
      }
    }
    assert.deepEqual(seen, items, `size ${size}: the pages hold every line once, in order`);
  }
});

test("pages: a page that starts on a top-level header repeats nothing; empty and past-the-end pages", () => {
  const items = flattenGroups(buildClassGroups(ROWS, LEVELS), () => false);
  const utlAt = items.findIndex((d) => d.kind === "group" && d.depth === 0 && d.node.values[0] === "Utilities");
  const page = pageOfDraw(items, 1, utlAt); // page 1 starts exactly on Utilities
  assert.equal(page[0].kind, "group");
  assert.ok(!page[0].continued);
  assert.deepEqual(pageOfDraw(items, 99, 5), []);
  assert.deepEqual(pageOfDraw([], 0, 5), []);
  assert.equal(drawPageCount([], 200), 1);
});

test("Global-sized list: 9,000 names group in well under a second", () => {
  const big: Row[] = [];
  for (let i = 0; i < 9000; i++) {
    big.push({ ticker: `T${i}`, adv: i % 7 ? i : null, economy: `E${i % 12}`, sector: `S${i % 30}`, subsector: `SS${i % 70}`, industryGroup: `IG${i % 150}`, industry: `I${i % 300}`, subindustry: `SI${i % 700}` });
  }
  const t0 = performance.now();
  const tree = buildClassGroups(big, LEVELS, { sums: { adv: (r) => r.adv }, order: { sum: "adv", dir: "desc" } });
  const items = flattenGroups(tree, () => false);
  const ms = performance.now() - t0;
  assert.equal(items.filter((d) => d.kind === "row").length, 9000);
  assert.ok(ms < 1000, `took ${ms.toFixed(0)} ms`);
});

// ── Universe › Baskets (§13) ────────────────────────────────────────────────

const WB = [
  { ticker: "EQIX", economy: "Finance", sector: "Real Estate", industry: "Data Center REITs" },
  { ticker: "PLD", economy: "Finance", sector: "Real Estate", industry: "Industrial REITs" },
];
const GLOBAL = [
  // The workbook name in the Global file: its own (older) class must not win.
  { ticker: "EQIX", fdsTicker: "EQIX-US", nation: "UNITED STATES", economy: "Finance", sector: "Real Estate", industry: "Specialty REITs" },
  // A Global-only UK listing: stored as HSBA-GB, older saves hold the row id.
  { ticker: "054052", fdsTicker: "HSBA-GB", nation: "UNITED KINGDOM", economy: "Finance", sector: "Banking", industry: "Diversified Banks" },
  // A Global-only US name: stored by its plain symbol.
  { ticker: "ARM", fdsTicker: "ARM-US", nation: "UNITED STATES", economy: "Technology", sector: "Semiconductors", industry: "Chip Design" },
];

test("baskets: a member reads its row under every spelling a basket may hold", () => {
  const rows = memberRowLookup(WB, GLOBAL);
  assert.equal(rows.get("EQIX")?.industry, "Data Center REITs", "workbook row wins");
  assert.equal(rows.get("EQIX-US")?.industry, "Data Center REITs", "a Global spelling of a workbook name reads the workbook row");
  assert.equal(rows.get("HSBA-GB")?.industry, "Diversified Banks");
  assert.equal(rows.get("054052")?.industry, "Diversified Banks", "older saves with the row id");
  assert.equal(rows.get("ARM")?.sector, "Semiconductors");
  assert.equal(rows.get("NOPE"), undefined);
});

test("baskets: weights shown only where the weighting fixes them", () => {
  const eq = fixedBasketWeights({ tickers: ["A", "B", "C", "D"], weighting: "equal" })!;
  assert.deepEqual([...eq.values()], [0.25, 0.25, 0.25, 0.25]);
  // Custom: a member with no weight of its own counts 1/n, then all are normalized.
  const cu = fixedBasketWeights({ tickers: ["A", "B"], weighting: "custom", customWeights: { A: 1.5 } })!;
  assert.ok(Math.abs(cu.get("A")! - 0.75) < 1e-12 && Math.abs(cu.get("B")! - 0.25) < 1e-12);
  for (const w of ["market_cap", "yahoo_cap", "fmp_cap_daily", "inverse_vol", "price"]) {
    assert.equal(fixedBasketWeights({ tickers: ["A"], weighting: w }), null, w);
  }
  assert.equal(fixedBasketWeights({ tickers: [], weighting: "equal" }), null);
});

test("baskets: members group by their rows, unknown names last under —, weights add up", () => {
  const rows = memberRowLookup(WB, GLOBAL);
  const members = ["ARM", "HSBA-GB", "EQIX", "ZZZZ", "PLD"];
  const weights = fixedBasketWeights({ tickers: members, weighting: "equal" });
  const tree = basketMemberTree(members, ["economy", "sector"], rows, weights);
  assert.deepEqual(tree.map((n) => n.trail.join(" › ")), ["Finance", "Technology › Semiconductors", BLANK_GROUP]);
  const fin = tree[0];
  assert.equal(fin.count, 3);
  assert.deepEqual(fin.children.map((c) => [c.trail.join(), c.rows]), [["Banking", ["HSBA-GB"]], ["Real Estate", ["EQIX", "PLD"]]]);
  assert.ok(Math.abs(fin.sums.weight.total - 0.6) < 1e-12);
  assert.deepEqual(tree[2].rows, ["ZZZZ"]);
  const total = tree.reduce((a, n) => a + n.sums.weight.total, 0);
  assert.ok(Math.abs(total - 1) < 1e-12);
  // No weights: counts only.
  assert.equal(basketMemberTree(members, ["economy"], rows, null)[0].sums.weight, undefined);
});

test("baskets: fold keys are per basket, and an added member's headers can be opened", () => {
  const rows = memberRowLookup(WB, GLOBAL);
  const keys = basketGroupKeys([{ id: "b1", tickers: ["EQIX", "ARM"] }, { id: "b2", tickers: ["EQIX"] }], ["economy", "sector"], rows);
  // b1: Finance › Real Estate (one chain) and Technology › Semiconductors; b2: one chain.
  assert.equal(keys.length, 3);
  assert.equal(new Set(keys).size, 3);
  assert.ok(keys.every((k) => k.startsWith("b1|") || k.startsWith("b2|")));
  const open = memberPathKeys("b2", "EQIX", ["economy", "sector"], rows);
  assert.ok(open.includes(keys.find((k) => k.startsWith("b2|"))!), "the merged header's key is among them");
  assert.equal(basketGroupKey("b2", groupKeyOf([["economy", "Finance"]])), open[0]);
  assert.deepEqual(basketGroupKeys([{ id: "b1", tickers: ["EQIX"] }], [], rows), []);
});

// ── Universe › Basket Performance (§14) ─────────────────────────────────────

test("perf: groups can be ordered by their members' average, not the total", () => {
  // Big has more members (a larger total) but a lower average than Small.
  const rows = [
    { t: "A", g: "Big", r: 0.02 }, { t: "B", g: "Big", r: 0.02 }, { t: "C", g: "Big", r: 0.02 }, { t: "D", g: "Big", r: null },
    { t: "E", g: "Small", r: 0.05 },
    { t: "F", g: "None", r: null },
  ];
  const opts = (stat?: "total" | "mean", dir: "asc" | "desc" = "desc") => ({ sums: { r: (x: (typeof rows)[number]) => x.r }, order: { sum: "r", dir, stat } });
  const names = (tree: GroupNode<(typeof rows)[number]>[]) => tree.map((n) => n.values[0]);
  assert.deepEqual(names(buildClassGroups(rows, ["g"], opts("total"))), ["Big", "Small", "None"]);
  assert.deepEqual(names(buildClassGroups(rows, ["g"], opts("mean"))), ["Small", "Big", "None"], "mean skips the member with no value; no value at all goes last");
  assert.deepEqual(names(buildClassGroups(rows, ["g"], opts("mean", "asc"))), ["Big", "Small", "None"]);
  const big = buildClassGroups(rows, ["g"], opts("mean"))[1];
  assert.equal(big.sums.r.known, 3);
  assert.ok(Math.abs(big.sums.r.total / big.sums.r.known - 0.02) < 1e-12);
});
