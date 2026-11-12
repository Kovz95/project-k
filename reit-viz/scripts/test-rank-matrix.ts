// Golden tests for Rank Matrix (lib/rankMatrix, lib/pairMatrix). Run: npx tsx scripts/test-rank-matrix.ts
import { percentiles, buildMatrix, isSplit, columnCorr, scopeHash, snapshotOf, diffVsSnap, addSnap, RM_SNAP_KEEP, type RMColumn, type RMSnap } from "../client/src/lib/rankMatrix";
import { buildPairMatrix, pairKey, type PMColumn } from "../client/src/lib/pairMatrix";
import { validateMatrix, forwardByMonth, type RMHist, type RMFwd } from "../client/src/lib/rankMatrixValidate";
import { validatePairMatrix, pairFwdByMonth, type PMHist, type PMFwd } from "../client/src/lib/pairMatrixValidate";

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

console.log("5. Validate: noisy views of one planted signal → Agreement beats each view; pure noise → nothing");
{
  function rng(seed: number) { let a = seed >>> 0; return () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
  const g = (r: () => number) => Math.sqrt(-2 * Math.log(Math.max(r(), 1e-12))) * Math.cos(2 * Math.PI * r());
  const keys = ["strength", "earnings", "pca", "seasonal", "analogs"] as const;
  const mk = (seed: number, signal: number) => {
    const r = rng(seed); const hists: Record<string, RMHist> = {}; const fwd: RMFwd = new Map();
    for (const k of keys) hists[k] = new Map();
    for (let m = 0; m < 60; m++) {
      const ym = `${2020 + Math.floor(m / 12)}-${String((m % 12) + 1).padStart(2, "0")}`;
      const f = new Map<string, number>(); fwd.set(ym, f);
      for (const k of keys) hists[k].set(ym, new Map());
      for (let n = 0; n < 60; n++) {
        const q = g(r); f.set(`N${n}`, signal * q + 4 * g(r));
        for (const k of keys) hists[k].get(ym)!.set(`N${n}`, q + 2.5 * g(r));
      }
    }
    return validateMatrix(hists as any, fwd, 21, [...keys], 3);
  };
  const v = mk(7, 0.6);
  const best = Math.max(...v.columns.map((c) => c.ic.mean ?? 0));
  check((v.agreement.ic.t ?? 0) > 3 && (v.agreement.ic.mean ?? 0) > best, `planted: Agreement IC ${v.agreement.ic.mean?.toFixed(3)} (t ${v.agreement.ic.t?.toFixed(2)}) > best single view ${best.toFixed(3)}`);
  const n = mk(8, 0);
  check(Math.abs(n.agreement.ic.t ?? 0) < 2.5 && Math.abs(n.splitSpread.t ?? 0) < 2.5, `noise: Agreement IC t ${n.agreement.ic.t?.toFixed(2)}, split spread t ${n.splitSpread.t?.toFixed(2)}`);
  check(v.months === 60 && v.columns.length === 5, `${v.months} months, ${v.decisions} name-months`);
  const fw = forwardByMonth(new Map([["A", { dates: ["2024-01-30", "2024-01-31", "2024-02-01", "2024-02-02"], adj: [1, 2, 4, 8] }]]), 2, "2024-01");
  check(Math.abs(fw.get("2024-01")!.get("A")! - Math.log(8 / 2) * 100) < 1e-9, "forward return from the month-end close, h bars ahead");
}

console.log("6. snapshots: save, diff, keep");
{
  const before = buildMatrix(["A", "B", "C"], [col("strength", { A: 3, B: 2, C: 1 }), col("pca", { A: 1, B: 2, C: 3 })], undefined, 2);
  const snap = snapshotOf(before, ["strength", "pca"], scopeHash(["A", "B", "C"]), "page", "2026-11-01");
  check(snap.rows.A.join(",") === "50,100,0" && snap.rows.C.join(",") === "50,0,100", `stored [agreement, strength, pca]: A ${snap.rows.A.join("/")}, C ${snap.rows.C.join("/")}`);
  const after = buildMatrix(["A", "B", "C", "D"], [col("strength", { A: 1, B: 2, C: 3, D: 4 }), col("pca", { A: 1, B: 2, C: 3, D: 4 })], undefined, 2);
  const d = diffVsSnap(after, snap);
  check(d.get("D")!.isNew && !d.get("A")!.isNew, "D is new, A isn't");
  check(d.get("A")!.dPct.strength === -100 && d.get("A")!.was.strength === 100, `A's strength fell from 100 to 0 (Δ ${d.get("A")!.dPct.strength})`);
  check(d.get("A")!.dAgree === 0 - 50, `A's Agreement change = now − then (${d.get("A")!.dAgree})`);
  check(scopeHash(["b", "A", "c"]) === scopeHash(["C", "a", "B"]) && scopeHash(["A", "B"]) !== scopeHash(["A", "C"]), "scope hash ignores order and case, changes with names");
  let list: RMSnap[] = [];
  for (let i = 0; i < RM_SNAP_KEEP + 5; i++) list = addSnap(list, { ...snap, date: `2026-${String(1 + Math.floor(i / 28)).padStart(2, "0")}-${String(1 + (i % 28)).padStart(2, "0")}`, id: `x${i}` });
  list = addSnap(list, { ...snap, scope: "other", id: "o" });
  check(list.filter((x) => x.scope === snap.scope).length === RM_SNAP_KEEP && list.some((x) => x.scope === "other"), `keeps the latest ${RM_SNAP_KEEP} per scope, other scopes untouched`);
  const replaced = addSnap(list, { ...snap, date: list.filter((x) => x.scope === snap.scope).at(-1)!.date, id: "same-day" });
  check(replaced.filter((x) => x.scope === snap.scope).length === RM_SNAP_KEEP && replaced.some((x) => x.id === "same-day"), "a second run the same day replaces that day's snapshot");
}

console.log("7. Pairs Validate: noisy calls on a planted relative move → consensus pays; noise → nothing");
{
  function rng(seed: number) { let a = seed >>> 0; return () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
  const g = (r: () => number) => Math.sqrt(-2 * Math.log(Math.max(r(), 1e-12))) * Math.cos(2 * Math.PI * r());
  const ks = ["disloc", "seasonal", "earnings"] as const;
  const mk = (seed: number, signal: number) => {
    const r = rng(seed); const hists: Record<string, PMHist> = {}; const fwd: PMFwd = new Map();
    for (const k of ks) hists[k] = new Map();
    for (let m = 0; m < 60; m++) {
      const ym = `${2020 + Math.floor(m / 12)}-${String((m % 12) + 1).padStart(2, "0")}`;
      const f = new Map<string, number>(); fwd.set(ym, f);
      for (const k of ks) hists[k].set(ym, new Map());
      for (let n = 0; n < 40; n++) {
        const key = pairKey(`A${n}`, `B${n}`), q = g(r);
        f.set(key, signal * q + 3 * g(r));
        for (const k of ks) { const v = q + 1.5 * g(r); hists[k].get(ym)!.set(key, { long: v > 0 ? `A${n}` : `B${n}`, s: Math.abs(v), text: "" }); }
      }
    }
    return validatePairMatrix(hists as any, fwd, 21, 2);
  };
  const v = mk(11, 1);
  const bestCol = Math.max(...v.columns.map((c) => c.trade.mean ?? 0));
  check((v.consensus.t ?? 0) > 3 && (v.consensus.mean ?? 0) > bestCol && (v.ic.t ?? 0) > 3, `planted: consensus ${v.consensus.mean?.toFixed(2)}% (t ${v.consensus.t?.toFixed(2)}) > best single ranking ${bestCol.toFixed(2)}%, IC t ${v.ic.t?.toFixed(2)}`);
  check((v.agreeing.mean ?? 0) > (v.conflicted.mean ?? 0), `agreeing pairs ${v.agreeing.mean?.toFixed(2)}% > conflicted ${v.conflicted.mean?.toFixed(2)}%`);
  const n = mk(12, 0);
  check(Math.abs(n.consensus.t ?? 0) < 2.5 && Math.abs(n.ic.t ?? 0) < 2.5, `noise: consensus t ${n.consensus.t?.toFixed(2)}, IC t ${n.ic.t?.toFixed(2)}`);
  const px = new Map([["AAA", { dates: ["2024-01-30", "2024-01-31", "2024-02-01", "2024-02-02"], adj: [1, 2, 4, 8] }], ["BBB", { dates: ["2024-01-30", "2024-01-31", "2024-02-01", "2024-02-02"], adj: [1, 1, 1, 2] }]]);
  const fw = pairFwdByMonth(px, [pairKey("BBB", "AAA")], 2, "2024-01");
  check(Math.abs(fw.get("2024-01")!.get(pairKey("AAA", "BBB"))! - (Math.log(8 / 2) - Math.log(2 / 1)) * 100) < 1e-9, "pair forward move = A ÷ B log change over h common bars from the month-end");
}

console.log(failures ? `\n${failures} FAILURE(S)` : "\nall passed");
process.exit(failures ? 1 : 0);
