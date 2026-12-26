// Golden tests for Relative Earnings Pair Rank (lib/pairEarnings). Run: npx tsx scripts/test-pair-earnings.ts
import { computePairEarnings, validatePairEarnings, scopePairs, PE_DEFAULTS } from "../client/src/lib/pairEarnings";
import type { EMInputs } from "../client/src/lib/earningsMomentum";

let failures = 0;
const check = (c: boolean, m: string) => { console.log(`${c ? "  ok  " : "  FAIL"} ${m}`); if (!c) failures++; };
function rng(seed: number) { let a = seed >>> 0; return () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const g = (r: () => number) => Math.sqrt(-2 * Math.log(Math.max(r(), 1e-12))) * Math.cos(2 * Math.PI * r());
const DATES: string[] = []; for (let t = Date.parse("2015-01-01T00:00:00Z"); DATES.length < 2600; t += 864e5) { const d = new Date(t); if (d.getUTCDay() % 6) DATES.push(d.toISOString().slice(0, 10)); }

/** Same-season prints every 63 bars (offset 0–19 bars by seed); `pead` = share of the reaction that keeps drifting over 40 bars. */
function stock(seed: number, pead: number, offset = seed % 20): EMInputs {
  const r = rng(seed), n = DATES.length; const drift = new Float64Array(n); const prints: EMInputs["prints"] = []; const shock = new Float64Array(n);
  for (let i = 60 + offset; i < n; i += 63) {
    const react = 4 * g(r); shock[i] = react / 100;
    for (let k = 1; k <= 40 && i + k < n; k++) drift[i + k] += (pead * react) / 100 / 40;
    prints.push({ reactionIdx: i, reactionDate: DATES[i], reportDate: DATES[i - 1], reactionRet: react, surprisePct: react / 2 + g(r), surpriseBars: 3 });
  }
  const closes: number[] = []; let p = 30; for (let i = 0; i < n; i++) { p *= Math.exp(shock[i] + drift[i] + 0.01 * g(r)); closes.push(p); }
  for (const pr of prints) pr.reactionRet = (closes[pr.reactionIdx] / closes[pr.reactionIdx - 1] - 1) * 100;
  return { ticker: `E${seed}`, dates: DATES, closes, prints, guidance: [] };
}

console.log("1. pair reads");
{
  const a = stock(1, 0, 0), b = stock(2, 0, 5), far = stock(3, 0, 25);
  const r = computePairEarnings([a, b, far], [["E1", "E2"], ["E1", "E3"]], { ...PE_DEFAULTS, maxGapDays: 20 });
  const live = r.months.flat();
  check(live.length > 20 && live.every((p) => p.gap >= 0), `${live.length} pair-months, every gap ≥ 0 (lead = better reaction)`);
  check(live.every((p) => (p.lead === "E1" || p.lag === "E1") && (p.lead !== "E3" && p.lag !== "E3")), "a leg printing 25 bars apart (> the 20-day season gap) is not paired; 5 bars apart is");
  const p = live[5]; const L = p.lead === "E1" ? a : b, G = p.lead === "E1" ? b : a;
  const pl = L.prints.filter((q) => q.reportDate === p.leadPrint)[0], pg = G.prints.filter((q) => q.reportDate === p.lagPrint)[0];
  check(Math.abs(p.gap - (pl.reactionRet - pg.reactionRet)) < 1e-9, `gap = lead reaction − lag reaction (${p.gap.toFixed(2)})`);
  const later = Math.max(pl.reactionIdx, pg.reactionIdx), m = DATES.indexOf(p.date);
  const want = (Math.log(L.closes[m] / L.closes[later]) - Math.log(G.closes[m] / G.closes[later])) * 100;
  check(p.drift != null && Math.abs(p.drift - want) < 1e-9, `drift = lead ÷ lag log move since the later reaction close (${p.drift?.toFixed(2)})`);
  const fw = (Math.log(L.closes[m + 21] / L.closes[m]) - Math.log(G.closes[m + 21] / G.closes[m])) * 100;
  check(p.fwd != null && Math.abs(p.fwd - fw) < 1e-9, "fwd = lead − lag 21-bar log return");
}

console.log("2. no look-ahead");
{
  const xs = [stock(11, 0.5), stock(12, 0.5), stock(13, 0.5)];
  const pairs = scopePairs(xs.map((x) => x.ticker));
  const full = computePairEarnings(xs, pairs, PE_DEFAULTS);
  const cut = 2000;
  const part = computePairEarnings(xs.map((x) => ({ ...x, dates: x.dates.slice(0, cut), closes: x.closes.slice(0, cut), prints: x.prints.filter((p) => p.reactionIdx < cut) })), pairs, PE_DEFAULTS);
  const key = (p: any) => `${p.lead}|${p.lag}|${p.gap}|${p.relSurp}|${p.drift}|${p.mom}|${p.tag}`;
  const fm = new Map(full.months.flat().map((p) => [`${p.ym}|${p.lead}|${p.lag}`, key(p)]));
  let same = 0, diff = 0; for (const p of part.months.flat()) { const q = fm.get(`${p.ym}|${p.lead}|${p.lag}`); if (q === undefined) { if (p.ym >= full.months.flat()[0]?.ym) diff++; continue; } if (q === key(p)) same++; else diff++; }
  check(diff === 0 && same > 30, `${same} pair-months identical on the truncated history, ${diff} differ`);
  // Surprise is withheld on the reaction bar itself.
  const x = xs[0], y = xs[1]; const i = Math.max(x.prints[8].reactionIdx, y.prints[8].reactionIdx);
  const cutAt = computePairEarnings([{ ...x, dates: DATES.slice(0, i + 1), closes: x.closes.slice(0, i + 1), prints: x.prints.filter((p) => p.reactionIdx <= i) }, { ...y, dates: DATES.slice(0, i + 1), closes: y.closes.slice(0, i + 1), prints: y.prints.filter((p) => p.reactionIdx <= i) }], [[x.ticker, y.ticker]], PE_DEFAULTS);
  check(cutAt.now.length === 1 && cutAt.now[0].relSurp === null && cutAt.now[0].barsSince === 0, "on the later reaction bar: pair live, relative surprise not known yet");
}

console.log("3. scope pairs");
{
  const grp: Record<string, string> = { A: "x", B: "x", C: "y", D: "y", E: "" };
  check(scopePairs(["A", "B", "C", "D", "E"]).length === 10, "5 legs → 10 unordered pairs");
  check(scopePairs(["A", "B", "C", "D", "E"], (t) => grp[t]).map((p) => p.join("/")).join(",") === "A/B,C/D", "same-group only → A/B, C/D (no-group names dropped)");
}

console.log("4. Validate: planted PEAD found, none without it");
{
  const mk = (base: number, pead: number) => { const xs = Array.from({ length: 24 }, (_, s) => stock(base + s, pead)); return computePairEarnings(xs, scopePairs(xs.map((x) => x.ticker)), PE_DEFAULTS); };
  const v = validatePairEarnings(mk(100, 0.8).months, 21);
  const t = (k: string) => v.tests.find((x) => x.k === k)!;
  check((t("react").t ?? 0) > 3 && (t("spread").t ?? 0) > 3 && (t("spread").mean ?? 0) > 0, `PEAD: relative reaction IC t ${t("react").t?.toFixed(2)}, long lead/short lag ${t("spread").mean?.toFixed(2)}% t ${t("spread").t?.toFixed(2)}, beat/miss t ${t("beatmiss").t?.toFixed(2)}`);
  const n = validatePairEarnings(mk(500, 0).months, 21);
  const tn = (k: string) => n.tests.find((x) => x.k === k)!;
  check(Math.abs(tn("react").t ?? 0) < 2.5 && Math.abs(tn("spread").t ?? 0) < 2.5, `no drift: IC t ${tn("react").t?.toFixed(2)}, spread t ${tn("spread").t?.toFixed(2)}, control t ${tn("mom").t?.toFixed(2)}`);
  check(v.decisions > 1000 && v.months > 40, `${v.decisions} pair-months over ${v.months} month-ends`);
}

console.log(failures ? `\n${failures} FAILURE(S)` : "\nall passed");
process.exit(failures ? 1 : 0);
