// Golden tests for Pair Rank › Pair Book (lib/pairBook). Run: npx tsx scripts/test-pair-book.ts
import { buildBook, rankBook, pairTrade, bookSnapshot, basisRanks, diffBook, type BookFilters } from "../client/src/lib/pairBook";
import { decomposeVerdicts, type VerdictMatrix } from "../client/src/lib/pairRank";

let failures = 0;
const check = (c: boolean, m: string) => { console.log(`${c ? "  ok  " : "  FAIL"} ${m}`); if (!c) failures++; };
function rng(seed: number) { let a = seed >>> 0; return () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const g = (r: () => number) => Math.sqrt(-2 * Math.log(Math.max(r(), 1e-12))) * Math.cos(2 * Math.PI * r());

function matrix(n: number, f: (i: number, j: number) => number): VerdictMatrix {
  const s = new Float32Array(n * n), conf = new Float32Array(n * n);
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) if (i !== j) { s[i * n + j] = f(i, j); conf[i * n + j] = 1; }
  return { n, s, conf };
}
const F: BookFilters = { minS: 0, nameCap: 0, minCorr: null, maxHalfLife: null, minAdv: null, onlyDisagree: false, limit: 1000 };
const n = 8;
const u = Array.from({ length: n }, (_, i) => (n - 1 - i) * 0.25 - 0.9); // name 0 best … name 7 worst
const order = Array.from({ length: n }, (_, i) => i);

console.log("1. a transitive (name-only) verdict matrix has no pair-specific ideas");
{
  const m = matrix(n, (i, j) => Math.tanh(u[i] - u[j]));
  const dec = decomposeVerdicts(m, 0);
  const rows = buildBook(m, dec, order, { tau: 0.05, confMin: 0, reversion: false });
  check(rows.every((r) => Math.abs(r.excess) < 1e-4), `every excess ≈ 0 (max ${Math.max(...rows.map((r) => Math.abs(r.excess))).toExponential(1)})`);
  const top = rankBook(rows, n, "direct", F)[0];
  check(top.long === 0 && top.short === n - 1, "Direct's top pair = rank #1 long vs rank #N short");
  check(rows.every((r) => r.orderAgrees), "the name order agrees with every call");
  check(rankBook(rows, n, "excess", { ...F, minS: 0 }).every((r) => r.excessScore < 1e-3), "Excess mode finds nothing material");
}

console.log("2. a planted pair-specific call surfaces in Excess mode");
{
  // Names 5 and 2: the order says 2 ≫ 5, but this pair's own chart says 5 beats 2.
  const m = matrix(n, (i, j) => (i === 5 && j === 2 ? 0.8 : i === 2 && j === 5 ? -0.8 : Math.tanh(u[i] - u[j])));
  const dec = decomposeVerdicts(m, 0);
  const rows = buildBook(m, dec, order, { tau: 0.05, confMin: 0, reversion: false });
  const ex = rankBook(rows, n, "excess", F);
  check(ex[0].long === 5 && ex[0].short === 2, `Excess #1 = 5 ▸ 2 (excess ${ex[0].excess.toFixed(2)})`);
  check(!ex[0].orderAgrees && rankBook(rows, n, "direct", { ...F, onlyDisagree: true }).some((r) => r.long === 5 && r.short === 2), "flagged as a call the name order disagrees with");
}

console.log("3. name cap");
{
  const m = matrix(n, (i, j) => Math.tanh(u[i] - u[j]));
  const rows = buildBook(m, decomposeVerdicts(m, 0), order, { tau: 0.05, confMin: 0, reversion: false });
  const capped = rankBook(rows, n, "direct", { ...F, nameCap: 2 });
  const count = new Map<number, number>(); for (const r of capped) { count.set(r.long, (count.get(r.long) ?? 0) + 1); count.set(r.short, (count.get(r.short) ?? 0) + 1); }
  check(Math.max(...count.values()) <= 2 && capped.length >= 4, `no name appears more than twice (${capped.length} pairs)`);
}

console.log("4. tradability");
{
  const r = rng(5); const days: string[] = []; for (let t = Date.parse("2018-01-01T00:00:00Z"); days.length < 900; t += 864e5) { const d = new Date(t); if (d.getUTCDay() % 6) days.push(d.toISOString().slice(0, 10)); }
  let f = 0, s = 0; const a: { time: string; value: number }[] = [], b: { time: string; value: number }[] = [];
  const theta = 0.05;
  for (const d of days) { f += 0.01 * g(r); s += -theta * s + 0.006 * g(r); a.push({ time: d, value: 100 * Math.exp(f + s) }); b.push({ time: d, value: 50 * Math.exp(f) }); }
  const t = pairTrade(a, b);
  check(t.corr != null && t.corr > 0.7, `common factor → high return correlation (${t.corr?.toFixed(2)})`);
  const hlTrue = Math.LN2 / -Math.log(1 - theta);
  check(t.halfLife != null && Math.abs(t.halfLife - hlTrue) / hlTrue < 0.5, `OU ratio half-life ≈ ${hlTrue.toFixed(1)}d (got ${t.halfLife?.toFixed(1)})`);
  const same = pairTrade(a, a);
  check(Math.abs((same.corr ?? 0) - 1) < 1e-9 && (same.ratioVol ?? 1) < 1e-9, "a name with itself: corr 1, ratio vol 0");
  const rw: { time: string; value: number }[] = []; let w = 0; for (const d of days) { w += 0.012 * g(r); rw.push({ time: d, value: 30 * Math.exp(w) }); }
  const tr = pairTrade(rw, b);
  check(tr.halfLife == null || tr.halfLife > 60, `unrelated random walks: no short half-life (${tr.halfLife?.toFixed(0) ?? "none"})`);
  // Tradable score folds correlation in.
  const m = matrix(2, (i, j) => (i === 0 ? 0.6 : -0.6));
  const rows = buildBook(m, decomposeVerdicts(m, 0), [0, 1], { tau: 0.1, confMin: 0, reversion: true, trade: new Map([[1, t]]) });
  check(Math.abs(rows[0].tradable - rows[0].direct * Math.min(1, t.corr!) * Math.max(0.25, Math.min(1, 63 / t.halfLife!))) < 1e-9, "Tradable = Direct × corr × half-life penalty");
}

console.log("5. snapshots: top pairs saved, NEW / moved / dropped");
{
  const legs = Array.from({ length: n }, (_, i) => `T${i}`);
  const m1 = matrix(n, (i, j) => Math.tanh(u[i] - u[j]));
  const snap = bookSnapshot(m1, legs, 0.05, 0, 5);
  check(snap.d.length === 5 && snap.d[0] === "T0>T7", `Direct list saved best first (${snap.d.join(" ")})`);
  check(Array.isArray(snap.e), "Excess list saved on small runs");
  // Next day T5 and T2 swap places in the name order.
  const u2 = u.slice(); [u2[2], u2[5]] = [u2[5], u2[2]];
  const m2 = matrix(n, (i, j) => Math.tanh(u2[i] - u2[j]));
  const rows2 = buildBook(m2, decomposeVerdicts(m2, 0), order, { tau: 0.05, confMin: 0, reversion: false });
  const curr = basisRanks(rows2, legs, "d");
  const diff = diffBook(curr, snap.d, 5);
  const today = [...curr.entries()].filter(([, r]) => r <= 5).map(([k]) => k);
  check(today.every((k) => diff.delta.has(k)) && diff.delta.size === 5, "every pair in today's top 5 gets a Δ");
  check(today.filter((k) => !snap.d.includes(k)).every((k) => diff.delta.get(k) === "new"), `pairs not in yesterday's list are NEW (${today.filter((k) => diff.delta.get(k) === "new").join(" ")})`);
  check(diff.dropped.every((x) => !today.includes(x.key)) && diff.dropped.length === today.filter((k) => !snap.d.includes(k)).length, `dropped = yesterday's pairs out of today's top 5 (${diff.dropped.map((x) => `${x.key} #${x.was}→${x.now ?? "—"}`).join(" ")})`);
  const same = diffBook(basisRanks(buildBook(m1, decomposeVerdicts(m1, 0), order, { tau: 0.05, confMin: 0, reversion: false }), legs, "d"), snap.d, 5);
  check([...same.delta.values()].every((v) => v === 0) && same.dropped.length === 0, "unchanged matrix → every Δ 0, nothing dropped");
  const big = bookSnapshot(matrix(310, (i, j) => Math.tanh((j - i) / 100)), Array.from({ length: 310 }, (_, i) => `B${i}`), 0.05, 0, 5);
  check(big.e === undefined && big.d.length === 5, "very large runs skip the Excess list");
}

console.log(failures ? `\n${failures} FAILURE(S)` : "\nall passed");
process.exit(failures ? 1 : 0);
