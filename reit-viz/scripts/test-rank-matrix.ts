// Golden tests for Rank Matrix (lib/rankMatrix, lib/pairMatrix). Run: npx tsx scripts/test-rank-matrix.ts
import { percentiles, buildMatrix, isSplit, columnCorr, type RMColumn } from "../client/src/lib/rankMatrix";
import { buildPairMatrix, pairKey, type PMColumn } from "../client/src/lib/pairMatrix";

let failures = 0;
const check = (c: boolean, m: string) => { console.log(`${c ? "  ok  " : "  FAIL"} ${m}`); if (!c) failures++; };
const col = (k: any, vals: Record<string, number>): RMColumn => ({ k, cells: new Map(Object.entries(vals).map(([n, v]) => [n, { v, text: "" }])), t: null, tNote: "", missing: 0 });

console.log("1. percentiles: higher value = higher percentile, ties share");
{
  const p = percentiles([{ name: "A", v: 3 }, { name: "B", v: 1 }, { name: "C", v: 2 }, { name: "D", v: 2 }, { name: "E", v: NaN }]);
  check(p.get("A")!.pct === 100 && p.get("A")!.rank === 1 && p.get("B")!.pct === 0, `best = #1 · 100, worst = 0 (A ${p.get("A")!.pct}, B ${p.get("B")!.pct})`);
  check(p.get("C")!.pct === p.get("D")!.pct && p.get("C")!.rank === 2 && p.get("C")!.pct === 50, "ties share rank 2 and the mid percentile (50)");
  check(!p.has("E"), "NaN gets no cell");
}

console.log("2. matrix: Agreement over present cells only, Split names the right columns");
{
  const strength = col("strength", { A: 10, B: 5, C: 1 });        // A 100, B 50, C 0
  const pca = col("pca", { A: -1, B: 0, C: 1 });                  // C 100, B 50, A 0
  const earn = col("earnings", { A: 7, B: 3 });                    // A 100, B 0; C blank
  const rows = buildMatrix(["A", "B", "C"], [strength, pca, earn], undefined, 2);
  const r = (n: string) => rows.find((x) => x.name === n)!;
  check(r("A").agreement === (100 + 0 + 100) / 3 && r("A").have === 3, `A agreement ${r("A").agreement?.toFixed(1)} over 3`);
  check(r("C").have === 2 && r("C").agreement === 50 && !r("C").cells.earnings, "C: no Earnings cell, agreement over its 2 cells (0, 100) = 50");
  check(r("A").split!.best !== "pca" && r("A").split!.worst === "pca" && r("A").split!.gap === 100, "A's split: worst = Resid s, gap 100");
  check(isSplit(r("A")) && !isSplit(r("B")), "A is a split (top 20% / bottom 20%), B isn't");
  const noPca = buildMatrix(["A", "B", "C"], [strength, pca, earn], ["strength", "earnings"], 2);
  check(noPca.find((x) => x.name === "A")!.agreement === 100 && !!noPca.find((x) => x.name === "A")!.cells.pca, "excluded column still shows but doesn't count toward Agreement");
  const thin = buildMatrix(["C"], [strength, pca, earn], undefined, 3);
  check(thin[0].agreement === null, "below the minimum rankings → no Agreement");
}

console.log("3. column correlation");
{
  const a = col("strength", { A: 1, B: 2, C: 3, D: 4, E: 5, F: 6 }), b = col("pca", { A: 10, B: 20, C: 30, D: 40, E: 50, F: 60 }), c = col("seasonal", { A: 6, B: 5, C: 4, D: 3, E: 2, F: 1 });
  check(Math.abs(columnCorr(a, b).rho! - 1) < 1e-9 && Math.abs(columnCorr(a, c).rho! + 1) < 1e-9, "same order → ρ 1, reversed → ρ −1");
}

console.log("4. pairs: direction, orientation invariance, conflict");
{
  const mk = (k: any, calls: Array<[string, string, string, number]>): PMColumn => ({ k, calls: new Map(calls.map(([a, b, long, s]) => [pairKey(a, b), { long, s, text: "" }])), t: null, tNote: "" });
  const c1 = mk("disloc", [["X", "Y", "X", 3], ["P", "Q", "Q", 1], ["M", "N", "M", 2]]);
  const c2 = mk("earnings", [["Y", "X", "X", 5], ["Q", "P", "P", 4]]);
  const rows = buildPairMatrix([c1, c2]);
  const r = (a: string, b: string) => rows.find((x) => x.key === pairKey(a, b))!;
  check(r("X", "Y").consensus!.long === "X" && r("X", "Y").cells.disloc!.pos > 50 && !r("X", "Y").conflict, "both rankings favour X → consensus long X, no conflict");
  check(r("P", "Q").conflict && r("P", "Q").split! > 0, "P/Q: one ranking favours each leg → conflict");
  // Same calls keyed the other way round give the same rows.
  const flipped = buildPairMatrix([mk("disloc", [["Y", "X", "X", 3], ["Q", "P", "Q", 1], ["N", "M", "M", 2]]), mk("earnings", [["X", "Y", "X", 5], ["P", "Q", "P", 4]])]);
  const same = rows.every((x) => { const y = flipped.find((z) => z.key === x.key)!; return y.consensus!.long === x.consensus!.long && Math.abs(y.agreement! - x.agreement!) < 1e-9; });
  check(same, "listing a pair's legs the other way round changes nothing");
  check(rows.every((x) => x.agreement! >= 0 && x.agreement! <= 100), "positions stay in 0–100");
}

console.log(failures ? `\n${failures} FAILURE(S)` : "\nall passed");
process.exit(failures ? 1 : 0);
