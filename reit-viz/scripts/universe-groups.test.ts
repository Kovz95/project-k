// Universe › Workbook "Group by" (docs/universe-group-by-plan.md §6.1, §7):
// the classification tree, merged one-child chains, order, sums, folding.
// Run: npx tsx --test scripts/universe-groups.test.ts
import test from "node:test";
import assert from "node:assert/strict";
import {
  BLANK_GROUP,
  allGroupKeys,
  buildClassGroups,
  flattenGroups,
  groupKeyOf,
  pathKeysOf,
  type GroupNode,
} from "@/lib/universeGroups";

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
